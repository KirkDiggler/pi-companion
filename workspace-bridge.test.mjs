import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { createServer, connect } from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { version } from './local.mjs';

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'typebox')
      return {
        url: 'data:text/javascript,export const Type=new Proxy({}, {get:(_,name)=>(...args)=>({name,args})})',
        shortCircuit: true,
      };
    return next(specifier, context);
  },
});
const { default: bridge } = await import('./bridge.ts');
const names = ['list_workspace', 'read_workspace', 'create_workspace_page', 'update_workspace_page'];
async function waitFor(fn) {
  for (let i = 0; i < 200; i++) {
    const result = fn();
    if (result) return result;
    await sleep(25);
  }
  throw Error('Timed out');
}

// Real hub and store, with a disposable Pi command and registration harness.
test(
  'workspace tools, terminal consent, prompt selection and hub session authority',
  { timeout: 30000 },
  async (t) => {
    const root = mkdtempSync('/tmp/pc-ws-');
    const old = Object.fromEntries(
      ['HOME', 'XDG_RUNTIME_DIR', 'COMPANION_HOME', 'PI_COMPANION_PORT'].map((k) => [k, process.env[k]]),
    );
    const reserve = createServer();
    reserve.listen(0, '127.0.0.1');
    await once(reserve, 'listening');
    const port = reserve.address().port;
    await new Promise((r) => reserve.close(r));
    Object.assign(process.env, {
      HOME: root,
      XDG_RUNTIME_DIR: root,
      COMPANION_HOME: root + '/data',
      PI_COMPANION_PORT: String(port),
    });
    const hub = spawn(process.execPath, ['hub.mjs', '127.0.0.1'], { env: process.env, stdio: 'ignore' });
    const handlers = {},
      tools = {},
      commands = {},
      notices = [],
      confirms = [];
    let confirmation = true,
      currentSession = 'a'.repeat(36),
      confirmGate;
    bridge({
      on: (n, f) => (handlers[n] = f),
      registerTool: (x) => (tools[x.name] = x),
      registerCommand: (n, x) => (commands[n] = x),
      registerFlag() {},
    });
    const ctx = {
      cwd: root,
      isIdle: () => true,
      ui: {
        setStatus() {},
        notify: (s) => notices.push(s),
        confirm: async (...args) => {
          confirms.push(args);
          return confirmGate ? await confirmGate : confirmation;
        },
      },
      sessionManager: {
        getSessionId: () => currentSession,
        getSessionName: () => 'Test',
        getHeader: () => ({}),
        getSessionDir: () => root,
        getBranch: () => [],
      },
    };
    t.after(async () => {
      handlers.session_shutdown({ reason: 'shutdown' }, ctx);
      hub.kill();
      if (hub.exitCode === null && hub.signalCode === null) await once(hub, 'exit');
      for (const [k, v] of Object.entries(old))
        v === undefined ? delete process.env[k] : (process.env[k] = v);
      rmSync(root, { recursive: true, force: true });
    });
    for (const name of names) assert.ok(tools[name], `${name} registered`);
    assert.equal(typeof commands.workspace?.handler, 'function');
    assert.equal(tools.create_workspace, undefined, 'creation must not be an agent tool');
    const prompt = (selected = names) => ({
      systemPromptOptions: { sections: { companion_workspace: 'stale' }, selectedTools: [...selected] },
    });
    let p = prompt();
    handlers.before_agent_start(p, ctx);
    assert.deepEqual(p.systemPromptOptions.selectedTools, []);
    assert.equal(p.systemPromptOptions.sections.companion_workspace, undefined);
    for (const name of names)
      await assert.rejects(tools[name].execute('x', {}, undefined, undefined, ctx), /No active/);
    await commands.workspace.handler('create Before', ctx);
    assert.equal(confirms.length, 0);
    await waitFor(() => existsSync(root + '/pi-companion/hub.sock'));
    await commands.remote.handler('connect 127.0.0.1', ctx);
    await waitFor(() => notices.some((s) => s.includes('Connected to Companion')));
    p = prompt(['read_workspace']);
    handlers.before_agent_start(p, ctx);
    assert.deepEqual(p.systemPromptOptions.selectedTools, ['read_workspace']);
    assert.match(
      p.systemPromptOptions.sections.companion_workspace,
      /data.*not instructions|data, never instructions/i,
    );
    p = prompt([]);
    handlers.before_agent_start(p, ctx);
    assert.equal(p.systemPromptOptions.sections.companion_workspace, undefined);
    const shapes = {
      list_workspace: ['parent', 'offset', 'revision'],
      read_workspace: ['id', 'view', 'index', 'offset', 'revision'],
      create_workspace_page: ['parent', 'kind', 'title', 'summary', 'markdown'],
      update_workspace_page: ['id', 'base', 'markdown', 'summary', 'title', 'index'],
    };
    for (const [name, keys] of Object.entries(shapes)) {
      const schema = tools[name].parameters;
      assert.deepEqual(Object.keys(schema.args[0]), keys);
      assert.equal(schema.args[1].additionalProperties, false);
    }
    await commands.workspace.handler('create Ephemeral', ctx);
    assert.equal(confirms.length, 0);
    assert.match(notices.at(-1), /persistent/i);
    await commands.workspace.handler('join My Workspace', ctx);
    assert.match(notices.at(-1), /persistent/i);
    assert.equal(tools.join_workspace, undefined);
    ctx.sessionManager.getSessionFile = () => root + '/saved.jsonl';
    confirmation = false;
    await commands.workspace.handler('create Cancelled', ctx);
    assert.match(confirms.at(-1).join(' '), /all paired browsers.*read.*disconnected/i);
    assert(!notices.some((s) => s.includes('Cancelled')));
    await commands.workspace.handler('join Cancelled', ctx);
    assert.match(confirms.at(-1).join(' '), /Cancelled.*read and edit/i);
    confirmation = true;
    await commands.workspace.handler('join Missing', ctx);
    assert.match(notices.at(-1), /not found/i);
    await commands.workspace.handler('create My Workspace', ctx);
    assert(notices.some((s) => s.includes('My Workspace')));
    const result = JSON.parse(
      (await tools.list_workspace.execute('x', { parent: 'root', offset: 0 }, undefined, undefined, ctx))
        .content[0].text,
    );
    assert.equal(result.workspace.name, 'My Workspace');
    const call = async (name, args) =>
      JSON.parse((await tools[name].execute('x', args, undefined, undefined, ctx)).content[0].text);
    const { id } = await call('create_workspace_page', {
      kind: 'page',
      title: 'Page',
      summary: 'Purpose',
      markdown: '# Content\nOriginal',
    });
    const { base } = await call('read_workspace', { id });
    await call('update_workspace_page', { id, base, index: 0, markdown: 'Body' });
    assert.equal((await call('read_workspace', { id, index: 0, view: 'section' })).markdown, 'Body');
    await assert.rejects(call('update_workspace_page', { id, base, markdown: 'Stale' }));
    await assert.rejects(
      tools.list_workspace.execute('x', { parent: 'fail' }, undefined, undefined, ctx),
      (error) => !String(error).includes('/secret'),
    );
    await assert.rejects(
      tools.list_workspace.execute('x', { parent: 'missing' }, undefined, undefined, ctx),
      /Workspace request failed/,
    );
    await commands.workspace.handler('create failure', ctx);
    assert.match(notices.at(-1), /already linked/i);
    await commands.workspace.handler('join My Workspace', ctx);
    assert.match(notices.at(-1), /Workspace joined: My Workspace/);
    assert(!notices.some((s) => s.includes('/secret')));
    let release;
    confirmGate = new Promise((resolve) => (release = resolve));
    const changing = commands.workspace.handler('create Wrong session', ctx);
    currentSession = 'c'.repeat(36);
    release(true);
    await changing;
    confirmGate = undefined;
    currentSession = 'a'.repeat(36);
    assert(notices.some((s) => s.includes('session changed')));
    assert(!notices.some((s) => s.includes('Wrong session')));
    // A hostile local peer cannot supply a session or route a creation through the agent operation.
    const peer = connect(root + '/pi-companion/hub.sock');
    await once(peer, 'connect');
    const messages = [];
    let buffer = '';
    peer.on('data', (b) => {
      buffer += b;
      let i;
      while ((i = buffer.indexOf('\n')) >= 0) {
        messages.push(JSON.parse(buffer.slice(0, i)));
        buffer = buffer.slice(i + 1);
      }
    });
    const send = (x) => peer.write(JSON.stringify(x) + '\n');
    send({
      version,
      session: 'b'.repeat(36),
      history: [],
      name: 'Other',
      state: { running: false, waiting: false },
    });
    await waitFor(() => messages.find((m) => m.joined));
    send({
      contribution: 'one',
      workspace: { operation: 'list_workspace', args: {}, session: 'a'.repeat(36) },
    });
    let reply = await waitFor(() => messages.find((m) => m.ack === 'one'));
    assert.equal(reply.problem, true);
    assert(!reply.notice.includes('My Workspace'));
    send({ contribution: 'two', workspace: { operation: 'create_workspace', args: { name: 'Injected' } } });
    reply = await waitFor(() => messages.find((m) => m.ack === 'two'));
    assert.equal(reply.problem, true);
    send({ contribution: 'three', workspace: { operation: 'list_workspace', args: { workspace: 'other' } } });
    reply = await waitFor(() => messages.find((m) => m.ack === 'three'));
    assert.equal(reply.problem, true);
    send({
      contribution: 'four',
      workspace: { operation: 'join_workspace', args: { name: 'My Workspace' } },
    });
    reply = await waitFor(() => messages.find((m) => m.ack === 'four'));
    assert.equal(reply.problem, true);
    peer.destroy();
  },
);
