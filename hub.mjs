// One detached relay. Pi owns sessions; the relay only retains opted-in live views.
import { createServer } from 'node:net';
import { randomUUID } from 'node:crypto';
import { rmSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { socketPath, write, listenLines, version } from './local.mjs';
import { startPhone } from './phone.mjs';
import { lockHub } from './host.mjs';
import { read, inherit } from './artifact.mjs';
import { artifactTool } from './page-tools.mjs';
import { pageAccess } from './page-access.mjs';
import { shareImage, readImage, storeImage, discardImage } from './images.mjs';
import { Board, openTerminal, loadWorkspace } from './dispatch.mjs';
import { linkMapExchange, loadMap, point, replyToMapQuestion, restoreMapHistory } from './shape.mjs';
import { linkTool, replyTool } from './map-chat.mjs';
import { createWorkspace, joinWorkspace, workspaceTool, WorkspaceError, linkedWorkspaceId } from './workspace.mjs';
const travel = process.argv[3] === '--travel';
const marker = join(homedir(), '.local/share/pi-companion/travel.enabled');
if (travel && !existsSync(marker)) process.exit(0);
const host = process.argv[2],
  path = socketPath();
const sessions = new Map(),
  connections = new Set();
const pages = pageAccess(sessions);
let phone,
  stopping = false;
const board = new Board(openTerminal, () => announce(), Date.now, loadWorkspace());
setInterval(() => board.tick(), 1000).unref();
const roster = () => ({
  version,
  work: board.list(),
  sessions: [...sessions.values()].map(({ id, name, state, workspaceId }) => ({
    id,
    name,
    ...(workspaceId ? {workspaceId} : {}),
    running: state.running,
    waiting: state.waiting,
  })),
});
const announce = () => phone?.broadcast(roster());
const pending = new Map();
// The connection is the authority for workspace ownership, never a supplied ID.
// Validate here too: local peers need not be Pi or honor the tool schemas.
const workspaceSchemas = {
  list_workspace: { parent: 'string', offset: 'integer', revision: 'string' },
  read_workspace: { id: 'string!', view: 'view', index: 'integer', offset: 'integer', revision: 'string' },
  create_workspace_page: { parent: 'string', kind: 'kind!', title: 'title!', summary: 'summary!', markdown: 'string' },
  update_workspace_page: { id: 'string!', base: 'string!', markdown: 'string', summary: 'summary', title: 'title', index: 'integer' },
};
function validWorkspaceArgs(operation, args) {
  if (!Object.hasOwn(workspaceSchemas, operation) || !args || typeof args !== 'object' || Array.isArray(args)) return false;
  const schema = workspaceSchemas[operation];
  if (Object.keys(args).some((key) => !Object.hasOwn(schema, key))) return false;
  return Object.entries(schema).every(([key, rule]) => {
    const required = rule.endsWith('!');
    const kind = required ? rule.slice(0, -1) : rule;
    const value = args[key];
    if (value === undefined) return !required && !Object.hasOwn(args, key);
    if (kind === 'integer') return Number.isSafeInteger(value) && value >= 0;
    if (typeof value !== 'string') return false;
    if (kind === 'view') return ['summary', 'full', 'sections', 'section'].includes(value);
    if (kind === 'kind') return ['directory', 'page'].includes(value);
    if (kind === 'title') return value.length <= 100;
    if (kind === 'summary') return value.length <= 240;
    return true;
  });
}

async function upload(id, text, bytes, authorized) {
  const target = sessions.get(id);
  if (!target) return [410, 'Session disconnected'];
  const key = await storeImage(target.session, bytes);
  const result = authorized()
    ? await send(id, text, { photo: { id: key, data: bytes.toString('base64') } })
    : [401, 'Unlock Companion again.'];
  // An interrupted acknowledgement is ambiguous: keep the copy for eventual history.
  if ([401, 409, 410, 503].includes(result[0]) && !result[1].includes('Check delivery'))
    await discardImage(target.session, key);
  return result;
}
function send(id, text, { photo, question } = {}) {
  const target = sessions.get(id);
  if (!target) return [410, 'Session disconnected'];
  const request = randomUUID();
  return new Promise((resolve) => {
    const timeout = setTimeout(
      () => finish([504, 'Delivery uncertain. Check Pi before retrying.']),
      7000,
    );
    function finish(result) {
      clearTimeout(timeout);
      pending.delete(request);
      resolve(result);
    }
    pending.set(request, { id, finish });
    write(target.socket, { request, text, photo, question });
  });
}
function stop() {
  if (stopping) return;
  stopping = true;
  clearTimeout(startup);
  server.close();
  phone?.stop();
  for (const socket of connections) socket.destroy();
}
const startup = travel ? undefined : setTimeout(stop, 15000);
function register(socket, hello) {
  if (hello.version !== version) {
    socket.end(
      JSON.stringify({
        notice: `Companion version mismatch: terminal ${hello.version ?? 'unknown'}, hub ${version}. Use matching builds. Restart idle Pi processes, resume with pi -r and check /remote version before reconnecting.`,
      }) + '\n',
    );
    return;
  }
  // Only the operator's explicit connect may create the listener and receive the first PIN.
  if (hello.resuming && !phone) return socket.destroy();
  if (hello.resuming ? hello.host !== phone.scope : hello.host && hello.host !== host) {
    write(socket, { notice: `Companion is already on ${host}. Use /remote connect ${host} to join.` });
    socket.end();
    return;
  }
  if (!/^[a-f0-9-]{16,64}$/i.test(hello.session) || !Array.isArray(hello.history))
    return socket.destroy();
  const id = randomUUID();
  const entry = {
    id,
    socket,
    session: hello.session,
    name: hello.name,
    history: hello.history.filter((line) => !line.inheritedFrom),
    state: hello.state,
  };
  const kickoff = hello.launched && !hello.history.length ? board.claim(entry) : undefined;
  if (hello.launched && !kickoff) {
    write(socket, { notice: 'No pending authorization for this terminal. No brief was started.' });
    socket.end();
    return;
  }
  clearTimeout(startup);
  if (kickoff) entry.name = board.assigned(entry).view.gap.issue;
  // The first Page request (including an agent's read_page) must never race recovery.
  const initial = entry.history.length;
  entry.ready = inherit(entry.session, hello.lineage).then(async () => {
    if (initial !== hello.history.length) {
      const restored = await restoreMapHistory(entry.session, hello.history, hello.lineage);
      // Preserve live messages received during recovery, including on an already-open stream.
      entry.history = restored.concat(entry.history.slice(initial));
      if (sessions.has(id)) phone.broadcast({ history: entry.history, ...entry.state }, id);
    }
    return true;
  }).catch(() => {
    write(socket, {
      notice: 'Artifact inheritance failed. Reconnect before editing the Page or Shape Map.',
    });
    return false;
  });
  sessions.set(id, entry);
  linkedWorkspaceId(entry.session).then(workspaceId => {
    if (sessions.get(id) !== entry || entry.workspaceId) return;
    entry.workspaceId = workspaceId;
    announce();
  }).catch(() => {}); // Unbound or unavailable: retain normal session navigation.
  if (!phone) {
    phone = dashboard(socket);
  }
  write(socket, {
    joined: true,
    dispatchEnabled: !!board.workspace,
    host: phone.scope,
    kickoff,
    launchName: kickoff ? entry.name : undefined,
    notice: `Connected to Companion · ${phone.status}`,
  });
  announce();
  return entry;
}
async function readySession(key) {
  const entry = sessions.get(key);
  if (!entry || !(await entry.ready) || !sessions.has(key))
    throw Error('Reconnect to recover session artifacts.');
  return entry.session;
}
function dashboard(initiator) {
  return startPhone(host, {
    travel,
    onInvitation: (notice) => {
      if (initiator) write(initiator, { notice });
    },
    report: (notice) => {
      for (const s of sessions.values()) write(s.socket, { notice });
    },
    onClose: () => {
      if (travel && !stopping) process.exitCode = 1;
      stop();
    },
    dispatch: (body, device) => board.action(body, device),
    onRevoke: (device) => board.revoke(device),
    snapshot: (key) => {
      if (!key) return roster();
      const target = sessions.get(key);
      return target && { history: target.history, ...target.state };
    },
    document: async (key, rev) => read(await readySession(key), rev),
    map: async (key, rev) => loadMap(await readySession(key), rev),
    point: async (key, rev, body) => point(await readySession(key), rev, body),
    active: (key) => sessions.has(key),
    image: async (key, id) => {
      const target = sessions.get(key);
      if (!target?.history.some((line) => line.image === id)) throw Error('Image not on this branch');
      return readImage(target.session, id);
    },
    send,
    upload,
  });
}
const server = createServer((socket) => {
  connections.add(socket);
  socket.on('error', () => socket.destroy());
  let entry;
  listenLines(socket, (msg) => {
    if (stopping || socket.writableEnded) return;
    if (!entry) {
      try {
        entry = register(socket, msg);
      } catch (error) {
        // A synchronous bind setup failure must not leave the flock held by an empty hub.
        connections.delete(socket);
        socket.end(JSON.stringify({ notice: `Companion startup failed: ${error.message}` }) + '\n');
        if (!phone) stop();
      }
      return;
    }
    if (msg.passkeys || msg.trust || msg.forget) {
      let notice;
      try {
        if (!travel) notice = 'Passkeys require travel mode.';
        else if (msg.trust) {
          phone.trust(msg.trust);
          notice = `Browser ${msg.trust} may create one passkey in the next five minutes. Open Sessions there.`;
        } else if (msg.forget)
          notice = phone.forget(Number(msg.forget))
            ? `Forgot passkey ${msg.forget} and revoked its browsers.`
            : 'Unknown passkey.';
        else
          notice =
            phone
              .passkeys()
              .map(
                (k) =>
                  `Passkey ${k.handle} · registered on ${k.label} · last used ${new Date(k.used).toISOString()}`,
              )
              .join('\n') || 'No saved passkeys';
      } catch (error) {
        notice = `Passkey operation failed: ${error.message}`;
      }
      write(socket, { notice });
      return;
    }
    if (msg.devices) {
      const rows = phone
        .devices()
        .map(
          ({ id, label, online, passkey }) =>
            `${id} · ${label} · ${online ? 'online' : 'offline'}${passkey ? ` · passkey ${passkey}` : ''}`,
        );
      write(socket, {
        notice: [
          rows.length ? 'Paired browsers' : 'No paired browsers',
          ...rows,
          '/remote pair · /remote revoke <id>',
        ].join('\n'),
      });
      return;
    }
    if (msg.pair) {
      const notify = (notice) => write(socket, { notice });
      try {
        notify(phone.pair(notify));
      } catch (error) {
        notify(`Pairing failed: ${error.message}`);
      }
      return;
    }
    if (msg.revoke) {
      write(socket, {
        notice: phone.revoke(msg.revoke)
          ? `Revoked browser ${msg.revoke}`
          : 'Unknown browser ID. Use /remote devices.',
      });
      return;
    }
    if (msg.status) {
      write(socket, {
        notice: `Pi Companion ${version} · connected · ${sessions.size} session${sessions.size === 1 ? '' : 's'} · ${phone.status}`,
      });
      return;
    }
    if (msg.workspaceCreate || msg.workspaceJoin || msg.workspace) {
      // Binding is a separate terminal command, never an agent operation.
      const request = msg.workspace;
      const binding = msg.workspaceJoin || msg.workspaceCreate;
      let job;
      if (binding && !(msg.workspaceCreate && msg.workspaceJoin) && !request &&
          typeof binding.name === 'string' && Object.keys(binding).length === 1) {
        const bind = msg.workspaceJoin ? joinWorkspace : createWorkspace;
        job = bind(entry.session, binding.name).then(result => {
          for (const peer of sessions.values()) {
            if (peer.session === entry.session) peer.workspaceId = result.workspace.id;
          }
          announce();
          return result;
        });
      } else if (request && !binding && typeof request === 'object' &&
                 validWorkspaceArgs(request.operation, request.args)) {
        job = Promise.resolve().then(() => workspaceTool(entry.session, request.operation, request.args));
      } else job = Promise.reject(Error('Invalid workspace request'));
      job.then((result) => write(socket, { ack: msg.contribution, notice: JSON.stringify(result) }))
        .catch((error) => write(socket, { ack: msg.contribution, problem: true,
          notice: error instanceof WorkspaceError ? `Workspace request failed: ${error.message}` : 'Workspace request failed. Check the operation, binding and current revision.' }));
      return;
    }
    if (msg.artifact) {
      const { operation, args } = msg.artifact;
      const foreign = ['list_sessions', 'set_session_pitch'].includes(operation) || (args && Object.hasOwn(args, 'source'));
      const job =
        foreign ? pages.tool(entry.id, operation, args) :
        operation === 'share_image'
          ? shareImage(entry.session, args)
          : readySession(entry.id).then((session) => {
              if (operation === replyTool) return replyToMapQuestion(session, entry.history, args);
              if (operation === linkTool) return linkMapExchange(session, entry.history, args);
              return artifactTool(session, operation, args);
            });
      job
        .then((result) => {
          write(socket, { ack: msg.contribution, notice: JSON.stringify(result) });
          if (result.changed && sessions.has(entry.id))
            phone.broadcast({ artifactChanged: ['update_page', 'update_section'].includes(operation) ? 'page' : 'map' }, entry.id);
        })
        .catch((error) =>
          write(socket, { ack: msg.contribution, problem: true, notice: error.message }),
        );
      return;
    }
    if (msg.gap || msg.report) {
      try {
        if (msg.gap) board.offer(entry, msg.gap);
        else {
          if (!board.report(entry, msg.report.kind, msg.report.text))
            throw Error('Report rejected: no assigned gap or invalid report.');
          if (msg.report.kind === 'handoff') {
            const v = board.assigned(entry).view,
              origin = sessions.get(v.origin);
            if (origin) write(origin.socket, { notice: `Handoff · ${v.gap.issue}: ${msg.report.text}` });
          }
        }
        write(socket, {
          ack: msg.contribution,
          notice: msg.gap ? 'Gap listed on Companion. No work launched.' : 'Contribution recorded.',
        });
      } catch (error) {
        write(socket, { ack: msg.contribution, problem: true, notice: String(error.message) });
      }
      return;
    }
    if (msg.shutdown) {
      if (travel) rmSync(marker, { force: true });
      stop();
      return;
    }
    if (msg.request) {
      const waiting = pending.get(msg.request);
      if (waiting?.id === entry.id) waiting.finish(msg.result);
      return;
    }
    if (msg.name !== undefined) {
      entry.name = msg.name;
      announce();
      return;
    }
    const { append, ...state } = msg.state;
    const changed =
      entry.state.running !== state.running || entry.state.waiting !== state.waiting;
    entry.state = state;
    if (state.running) board.started(entry);
    if (append) entry.history.push(append);
    phone.broadcast(msg.state, entry.id);
    if (changed) announce();
  });
  socket.on('close', () => {
    connections.delete(socket);
    if (!entry) return;
    sessions.delete(entry.id);
    board.leave(entry);
    for (const p of pending.values())
      if (p.id === entry.id) p.finish([410, 'Session disconnected. Check delivery before retrying.']);
    if (stopping) return;
    phone.drop(entry.id);
    announce();
    if (!travel && !sessions.size) stop();
  });
});
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
// Never unlink a winning hub’s socket. Linux holds the lock across exec.
if (process.platform === 'darwin' && !lockHub(path + '.lock')) process.exit(0);
if (travel) phone = dashboard();
rmSync(path, { force: true });
server.listen(path);
