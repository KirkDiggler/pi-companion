import { createServer as httpsServer } from 'node:https';
import { createServer as httpServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { certificate, desktopOpener } from './host.mjs';
import { macTailnet } from './mac-tailnet.mjs';
import { Devices } from './devices.mjs';
import { preparePhoto } from './images.mjs';
import { Passkeys } from './passkeys.mjs';
import { homedir } from 'node:os';
import { execFileSync, execFile } from 'node:child_process';
import { networkInterfaces, tmpdir } from 'node:os';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isIPv4 } from 'node:net';
import QRCode from 'qrcode';
import { dashboardPort, socketPath } from './local.mjs';
import { browseWorkspace } from './workspace.mjs';

function tailnet() {
  let status;
  try {
    status = JSON.parse(
      execFileSync('tailscale', ['status', '--json'], {
        encoding: 'utf8',
        timeout: 5000,
        stdio: ['ignore', 'pipe', 'pipe'],
      }),
    );
  } catch {
    throw Error('Cannot read Tailscale status. Check tailscale status and sign in.');
  }
  const self = status.Self;
  const dns = self?.DNSName?.replace(/\.$/, '');
  const login = status.User?.[self?.UserID]?.LoginName;
  if (
    status.BackendState !== 'Running' ||
    !self?.Online ||
    self.Tags?.length ||
    !login ||
    !Number.isSafeInteger(self.UserID)
  )
    throw Error('Tailscale requires an online, user-owned desktop.');
  if (
    !dns ||
    !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+\.ts\.net$/.test(dns) ||
    !status.CertDomains?.includes(dns)
  )
    throw Error('Enable Tailscale HTTPS certificates for this desktop.');
  // Serve rewrites Host for Unix sockets. Only trust its headers on this private socket,
  // never on a TCP listener. The hub lock protects stale socket removal.
  const path = join(socketPath(), '..', 'serve.sock');
  return {
    path,
    dns,
    owner: login,
    accepts(headers) {
      return (
        headers.host === 'localhost' &&
        headers['x-forwarded-host'] === dns &&
        headers['x-forwarded-proto'] === 'https' &&
        headers['tailscale-user-login'] === login &&
        headers['tailscale-funnel-request'] === undefined
      );
    },
  };
}

function network(host) {
  if (host === '127.0.0.1') return (ip) => ip === host;
  const nic = Object.values(networkInterfaces())
    .flat()
    .find((n) => n.address === host);
  if (
    !isIPv4(host) ||
    !nic ||
    nic.internal ||
    !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)
  ) {
    throw Error('Specify a private IPv4 address assigned to this workstation.');
  }
  const networkPart = (ip) =>
    ip
      .split('.')
      .map((v, i) => Number(v) & Number(nic.netmask.split('.')[i]))
      .join('.');
  return (ip) => isIPv4(ip) && networkPart(ip) === networkPart(host);
}

function showDesktop(url, fingerprint, pin, report) {
  const dir = mkdtempSync(join(tmpdir(), 'companion-pair-'));
  const file = join(dir, 'pair.html');
  const remove = () => rmSync(dir, { recursive: true, force: true });
  try {
    const qr = QRCode.create(url).modules;
    let path = '';
    for (let y = 0; y < qr.size; y++)
      for (let x = 0; x < qr.size; x++) if (qr.get(y, x)) path += `M${x} ${y}h1v1h-1z`;
    writeFileSync(
      file,
      `<!doctype html><meta charset="utf-8"><title>Pair a browser · Pi Companion</title>
    <style>body{color:#e2f6f4;background:#10191e;font:18px/1.45 system-ui;max-width:680px;text-align:center;margin:4vh auto}svg{width:min(33vh,340px);background:white;border-radius:14px}code{color:#82e8cb;font-size:19px}strong{font:600 36px monospace;letter-spacing:5px}</style>
    <h1>Pi Companion · Pair all connected sessions</h1><svg viewBox="-4 -4 ${qr.size + 8} ${qr.size + 8}" shape-rendering="crispEdges"><path d="${path}"/></svg>
    <p><a href="${url}" target="_blank" rel="noopener noreferrer" style="color:#82e8cb">${url}</a></p>Open this link on the desktop or scan on home Wi-Fi. Check the <b>certificate SHA-256</b> in your browser’s own certificate viewer, not in the web page. Compare all four lines. If unavailable or different, stop.
    <p><code>${fingerprint.match(/(?:[\dA-F]{2}:?){8}/g).join('<br>')}</code></p>
    Only after verification, enter this one-time PIN in the new tab:<p><strong>${pin}</strong></p>Valid for five minutes · Close this tab after pairing.`,
      { mode: 0o600 },
    );
    execFile(desktopOpener(), [file], (err) => {
      if (err) report(`Open ${file} on the desktop`);
    });
    return remove;
  } catch (e) {
    remove();
    throw e;
  }
}

export function startPhone(
  host,
  {
    report,
    onInvitation = report,
    travel = false,
    platform = process.platform,
    macBackend = macTailnet,
    snapshot,
    send,
    onClose,
    document,
    image,
    upload,
    map,
    point,
    active,
    dispatch,
    onRevoke,
  },
) {
  const diagramLib = readFileSync(
    new URL('./node_modules/mermaid/dist/mermaid.min.js', import.meta.url),
    'utf8',
  );
  const diagramPage = readFileSync(new URL('./diagram.html', import.meta.url), 'utf8');
  const mac = host === 'tailscale' && platform === 'darwin' ? macBackend(dashboardPort()) : null;
  const serve = host === 'tailscale' && !mac ? tailnet() : null;
  const remote = mac || serve;
  if (travel && !remote) throw Error('Travel mode requires Tailscale');
  const keys = travel
    ? new Passkeys(
        join(process.env.COMPANION_HOME || join(homedir(), '.pi', 'companion'), 'travel'),
        remote.dns,
        remote.owner,
        mac?.origin,
      )
    : null;
  const allowed = remote ? null : network(host);
  let tls, peerTimer, renewTimer;
  const files = new Map(
    [
      ['/', ['text/html; charset=utf-8', 'index.html']],
      ['/phone.js', ['text/javascript; charset=utf-8', 'phone.js']],
      [
        '/webauthn.js',
        [
          'text/javascript; charset=utf-8',
          'node_modules/@simplewebauthn/browser/dist/bundle/index.umd.min.js',
        ],
      ],
      ['/page.js', ['text/javascript; charset=utf-8', 'page.js']],
      ['/workspace.js', ['text/javascript; charset=utf-8', 'workspace.js']],
      ['/surface-rail.js', ['text/javascript; charset=utf-8', 'surface-rail.js']],
      ['/surface-rail.css', ['text/css; charset=utf-8', 'surface-rail.css']],
      ['/surface-picker.js', ['text/javascript; charset=utf-8', 'surface-picker.js']],
      ['/surface-picker.css', ['text/css; charset=utf-8', 'surface-picker.css']],
      ['/surface-panes.js', ['text/javascript; charset=utf-8', 'surface-panes.js']],
      ['/surface-panes.css', ['text/css; charset=utf-8', 'surface-panes.css']],
      ['/workspace.css', ['text/css; charset=utf-8', 'workspace.css']],
      ['/map.js', ['text/javascript; charset=utf-8', 'map.js']],
      ['/board.js', ['text/javascript; charset=utf-8', 'board.js']],
      ['/map.css', ['text/css; charset=utf-8', 'map.css']],
      [
        '/markdown.js',
        [
          'text/javascript; charset=utf-8',
          'node_modules/markdown-it/dist/browser/markdown-it.umd.min.js',
        ],
      ],
    ].map(([url, [mime, path]]) => [url, [mime, readFileSync(new URL(path, import.meta.url))]]),
  );
  if (travel)
    files.get('/')[1] = Buffer.from(
      files
        .get('/')[1]
        .toString()
        .replace('<!-- travel -->', '<script src="/webauthn.js"></script>'),
    );
  let origin,
    closed = false,
    pairedOnce = false;
  const devices = new Devices();
  const streams = new Map();
  let uploads = 0;
  function pair(notify = onInvitation) {
    if (!origin || closed) throw Error('Companion is not ready to pair.');
    const pin = devices.invite(
      (code) =>
        remote || host === '127.0.0.1'
          ? undefined
          : showDesktop(origin + '/', tls.fingerprint, code, notify),
      () => {
        if (!travel && !pairedOnce) stop('Pairing expired');
        else report('Unused invitation expired. Use /remote pair for a new PIN.');
      },
    );
    if (remote)
      return `${origin}/\nPIN: ${pin}\nPrivate Tailscale only · verify this HTTPS address. Never accept certificate warnings.`;
    return `${origin}/\nSHA256: ${tls.fingerprint}\nPIN: ${pin}`;
  }
  function revoke(id) {
    if (!devices.revoke(id)) return false;
    activity.delete(id);
    onRevoke?.(id);
    for (const [res, stream] of streams)
      if (stream.device === id) {
        streams.delete(res);
        res.end(JSON.stringify({ revoked: true }) + '\n');
      }
    return true;
  }
  // Background polling and open streams must not renew an unattended browser.
  const idle = 4 * 60 * 60_000;
  const activity = new Map();
  let lastUse = Date.now();
  function touch(client) {
    lastUse = Date.now();
    activity.set(client.id, lastUse);
  }
  function expireIdle() {
    const cutoff = Date.now() - idle;
    for (const [id, used] of activity) if (used <= cutoff) revoke(id);
  }
  const heartbeat = setInterval(() => {
    expireIdle();
    if (!travel && pairedOnce && Date.now() - lastUse >= idle)
      return stop('Companion stopped after four idle hours');
    broadcast(null);
  }, 15000);
  function write(res, event) {
    if (res.writableLength > 2 * 1024 * 1024) return res.destroy();
    res.write(JSON.stringify(event) + '\n');
  }
  function broadcast(event, key = '') {
    expireIdle();
    for (const [res, stream] of streams) {
      if (mac && !mac.accepts(res.req)) {
        streams.delete(res);
        res.end();
        continue;
      }
      if (!event || key === stream.key) write(res, event);
    }
  }
  function drop(key) {
    for (const [res, stream] of streams)
      if (stream.key === key) {
        streams.delete(res);
        res.end();
      }
  }
  function stop(reason) {
    if (closed) return;
    closed = true;
    devices.close();
    activity.clear();
    clearInterval(heartbeat);
    clearTimeout(peerTimer);
    clearTimeout(renewTimer);
    for (const res of streams.keys()) res.end();
    server.close();
    server.closeAllConnections();
    if (reason) report(reason);
    onClose();
  }
  const createServer = serve ? httpServer : httpsServer;
  const server = createServer(
    {
      ...(!serve ? { minVersion: 'TLSv1.2' } : {}),
      requestTimeout: 15000,
      headersTimeout: 10000,
    },
    (req, res) => {
      function reply(code, body = '', type = 'text/plain; charset=utf-8') {
        res.writeHead(code, { 'Content-Type': type });
        res.end(body);
      }
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; img-src blob:; frame-src 'self'; connect-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      );
      if (
        closed ||
        !origin ||
        (mac
          ? !mac.accepts(req)
          : serve
            ? !serve.accepts(req.headers)
            : !allowed(req.socket.remoteAddress) || `https://${req.headers.host}` !== origin) ||
        (req.headers.origin && req.headers.origin !== origin)
      )
        return reply(403);
      if (req.method === 'GET' && files.has(req.url)) {
        const [type, body] = files.get(req.url);
        return reply(200, body, type);
      }
      if (req.method === 'GET' && req.url === '/diagram') {
        const nonce = randomBytes(18).toString('base64');
        res.setHeader(
          'Content-Security-Policy',
          `sandbox allow-scripts; default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'`,
        );
        return reply(
          200,
          diagramPage.replaceAll('NONCE', nonce).replace('/*LIB*/', () => diagramLib),
          'text/html; charset=utf-8',
        );
      }
      const pairing = req.url === '/pair' && req.method === 'POST';
      const client = devices.authorize(req.headers.authorization);
      const authorized = () => {
        expireIdle();
        return (
          (!mac || mac.accepts(req)) &&
          !!client &&
          devices.authorize(req.headers.authorization) === client
        );
      };
      const ceremony =
        keys &&
        req.method === 'POST' &&
        req.url.match(/^\/passkey\/(register|unlock)\/(begin|finish)$/);
      if (!pairing && ceremony?.[1] !== 'unlock' && !authorized()) return reply(401);
      if (req.method === 'GET' && (req.url === '/workspaces' || req.url.startsWith('/workspaces?'))) {
        const query = new URL(req.url, 'https://companion.invalid').searchParams;
        const args = {};
        for (const [key, value] of query) {
          if (!['workspace', 'parent', 'id', 'view', 'offset', 'index', 'revision'].includes(key) ||
              Object.hasOwn(args, key)) return reply(400, 'Invalid workspace request');
          if (key === 'offset' || key === 'index') {
            if (!/^(0|[1-9]\d*)$/.test(value) || !Number.isSafeInteger(Number(value)))
              return reply(400, 'Invalid workspace request');
            args[key] = Number(value);
          } else args[key] = value;
        }
        if ((!args.workspace && Object.keys(args).length) || (args.id && args.parent))
          return reply(400, 'Invalid workspace request');
        Promise.resolve().then(() => browseWorkspace(args)).then((data) => {
          if (closed || res.destroyed) return;
          if (!authorized()) return reply(401);
          // Never expose write revisions through the browser projection.
          const { base, ...projection } = data;
          reply(200, JSON.stringify(projection), 'application/json');
        }).catch(() => {
          if (closed || res.destroyed || res.writableEnded) return;
          if (!authorized()) return reply(401);
          reply(404, 'Workspace unavailable');
        });
        return;
      }
      const photo =
        req.method === 'GET' && req.url.match(/^\/image\/([a-f0-9-]{36})\/([a-f0-9-]{36})$/);
      if (photo) {
        const [, key, id] = photo;
        if (!active(key)) return reply(410);
        image(key, id)
          .then((bytes) => {
            if (closed || res.destroyed) return;
            if (!authorized()) return reply(401);
            if (!active(key)) return reply(410);
            reply(200, bytes, 'image/webp');
          })
          .catch(() => reply(404));
        return;
      }
      const incoming = req.method === 'POST' && req.url.match(/^\/upload\/([a-f0-9-]{36})$/);
      if (incoming) {
        const key = incoming[1],
          type = req.headers['content-type'] || '';
        if (req.headers.origin !== origin || !type.startsWith('multipart/form-data;'))
          return reply(403);
        if (!active(key)) return reply(410, 'Session disconnected');
        const max = 12 * 1024 * 1024 + 128 * 1024;
        if (Number(req.headers['content-length']) > max) return reply(413, 'Photo exceeds 12 MiB');
        if (uploads >= 2) return reply(429, 'Another upload is in progress. Try again.');
        uploads++;
        const valid = () => !closed && !res.destroyed && authorized();
        async function receive() {
          const chunks = [];
          let size = 0;
          for await (const chunk of req) {
            size += chunk.length;
            if (size > max) return reply(413, 'Photo exceeds 12 MiB');
            chunks.push(chunk);
          }
          if (!valid()) return reply(401, 'Unlock Companion again.');
          let bytes, text;
          try {
            const form = await new Response(Buffer.concat(chunks), {
              headers: { 'Content-Type': type },
            }).formData();
            const photo = form.get('photo');
            text = form.get('text') ?? '';
            if (
              !(photo instanceof File) ||
              form.getAll('photo').length !== 1 ||
              typeof text !== 'string' ||
              text.length > 16000
            )
              throw Error();
            bytes = await preparePhoto(Buffer.from(await photo.arrayBuffer()));
          } catch {
            return reply(400, 'Choose one still PNG, JPEG or WebP up to 12 MiB and 24 MP.');
          }
          if (!valid()) return reply(401, 'Unlock Companion again.');
          if (!active(key)) return reply(410, 'Session disconnected');
          touch(client);
          const [code, msg] = await upload(key, text.trim(), bytes, valid);
          reply(code, msg);
        }
        receive()
          .catch(() => {
            if (!res.destroyed && !res.writableEnded)
              reply(503, 'Photo delivery uncertain. Check Pi before retrying.');
          })
          .finally(() => uploads--);
        return;
      }
      const match = req.url.match(
        /^\/(events|artifact|send|map|point)\/([a-f0-9-]{36})(?:\/([a-f0-9]{40}))?$/,
      );
      const [, action, id = '', revision = ''] = match || [];
      if (id && !active(id)) return reply(410, 'Session disconnected');
      if (req.method === 'GET' && (action === 'artifact' || action === 'map')) {
        const readDoc = action === 'map' ? map : document;
        readDoc(id, revision)
          .then((data) => {
            if (closed || res.destroyed) return;
            if (!authorized()) return reply(401);
            if (!active(id)) return reply(410, 'Session disconnected');
            reply(200, JSON.stringify(data), 'application/json');
          })
          .catch(() => reply(404, 'Document unavailable'));
        return;
      }
      if (req.method === 'GET' && (req.url === '/events' || (action === 'events' && !revision))) {
        res.writeHead(200, {
          'Content-Type': 'application/x-ndjson',
          'X-Companion-Device': client.id,
        });
        streams.set(res, { key: id, device: client.id });
        res.on('close', () => streams.delete(res));
        write(res, snapshot(id));
        if (!id && keys?.granted(client)) write(res, { grant: true });
        return;
      }
      const selection = action === 'point' && revision;
      const dispatching = req.method === 'POST' && req.url === '/dispatch';
      if (
        !pairing &&
        !ceremony &&
        !dispatching &&
        (req.method !== 'POST' ||
          (req.url !== '/activity' && !selection && (action !== 'send' || revision)))
      )
        return reply(404);
      if (req.headers.origin !== origin || req.headers['content-type'] !== 'text/plain')
        return reply(403);
      let body = '';
      req.setEncoding('utf8');
      req.on('data', (chunk) => {
        if (res.writableEnded) return;
        if (body.length + chunk.length > 16000) return reply(413, 'Message too long');
        body += chunk;
      });
      req.on('end', async () => {
        if (closed || res.writableEnded || res.destroyed) return;
        if (mac && !mac.accepts(req)) return reply(403);
        if (ceremony) {
          const [, kind, step] = ceremony;
          const target = kind === 'register' ? client : undefined;
          const active = () =>
            !closed && !res.destroyed && (!mac || mac.accepts(req)) && (!target || authorized());
          try {
            if (!active()) return reply(401);
            if (step === 'begin') {
              const { ticket, options } = await keys.begin(kind, target);
              res.setHeader(
                'Set-Cookie',
                `__Host-pi-${kind}=${ticket}; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=120`,
              );
              return reply(200, JSON.stringify(options), 'application/json');
            }
            const ticket = req.headers.cookie
              ?.split('; ')
              .find((c) => c.startsWith(`__Host-pi-${kind}=`))
              ?.split('=')[1];
            const handle = await keys.finish(kind, target, ticket, JSON.parse(body), active);
            if (target) {
              report(`Passkey ${handle} registered on browser ${target.id}. /remote passkeys`);
              return reply(204);
            }
            const session = devices.issue(req.headers['user-agent'], handle);
            touch(session.client);
            return reply(200, session.token);
          } catch {
            return reply(403, 'Passkey unavailable, expired or not verified.');
          }
        }
        if (pairing) {
          const accepted = devices.accept(body, req.headers['user-agent']);
          if (!accepted)
            return reply(
              403,
              'Invalid or expired PIN. Use /remote pair in a connected terminal for a new one.',
            );
          pairedOnce = true;
          touch(accepted.client);
          report(
            `Paired browser ${accepted.client.id} · ${accepted.client.label} · /remote devices to manage access`,
          );
          return reply(200, accepted.token);
        }
        if (!authorized()) return reply(401);
        touch(client);
        if (req.url === '/activity') return reply(204);
        if (!body.trim()) return reply(400, 'Empty message');
        try {
          if (dispatching) {
            const result = dispatch(JSON.parse(body), client.id);
            return reply(result.status, JSON.stringify(result), 'application/json');
          }
          const target = selection && JSON.parse(body);
          const text = selection ? await point(id, revision, target) : body.trim();
          if (closed || res.destroyed) return;
          if (!authorized()) return reply(401);
          const [code, message] = await send(id, text, { question: target?.kind === 'question' });
          reply(code, message);
        } catch (error) {
          if (error instanceof SyntaxError) return reply(400, 'Invalid selection');
          if ([400, 404, 409].includes(error.status)) return reply(error.status, error.message);
          reply(503, 'Could not submit to Pi');
        }
      });
    },
  );
  const port = serve ? undefined : dashboardPort();
  server.on('error', (err) =>
    stop(
      !serve && err.code === 'EADDRINUSE'
        ? `Companion cannot bind ${host}:${port}: port already in use. Set PI_COMPANION_PORT before starting Pi.`
        : err.message,
    ),
  );
  async function checkPeers() {
    try {
      await mac.refresh();
    } catch {
      return stop('Lost Tailscale identity. Check the VPN and restart Companion.');
    }
    if (closed) return;
    for (const res of streams.keys())
      if (!mac.accepts(res.req)) {
        streams.delete(res);
        res.end();
      }
    peerTimer = setTimeout(checkPeers, 15000);
  }
  async function renew() {
    try {
      const next = await mac.certificate();
      if (closed) return;
      server.setSecureContext({ cert: next.cert, key: next.key, minVersion: 'TLSv1.2' });
      tls = next;
    } catch {
      if (closed) return;
      if (tls.expires < Date.now() + 3600000)
        return stop('Tailscale certificate renewal required.');
      renewTimer = setTimeout(renew, 1800000);
      return;
    }
    renewTimer = setTimeout(renew, 12 * 3600000);
  }
  async function listen() {
    if (serve) rmSync(serve.path, { force: true });
    else {
      tls = mac ? await mac.certificate() : await certificate(host);
      if (closed) return;
      if (mac) {
        await checkPeers();
        if (closed) return;
        renewTimer = setTimeout(renew, 12 * 3600000);
      }
      server.setSecureContext({ cert: tls.cert, key: tls.key, minVersion: 'TLSv1.2' });
    }
    server.listen(serve ? { path: serve.path } : { port, host: mac?.address ?? host }, () => {
      if (closed) return;
      origin = mac
        ? mac.origin
        : serve
          ? `https://${serve.dns}`
          : `https://${host}:${server.address().port}`;
      if (travel) return;
      try {
        onInvitation(pair());
      } catch (e) {
        stop(e.message);
      }
    });
  }
  listen().catch((error) => stop('Could not start Companion: ' + error.message));
  return {
    scope: mac
      ? `tailscale:${mac.dns}:${port}:${mac.user}`
      : serve
        ? `tailscale:${serve.dns}`
        : host,
    stop,
    broadcast,
    drop,
    pair,
    revoke,
    trust(id) {
      expireIdle();
      if (!keys) throw Error('Enable travel mode first.');
      const browser = devices.list().find((d) => d.id === id);
      keys.grant(browser);
      for (const [res, stream] of streams)
        if (stream.device === id && !stream.key) write(res, { grant: true });
    },
    passkeys() {
      return keys?.list() ?? [];
    },
    forget(handle) {
      if (!keys?.forget(handle)) return false;
      for (const device of devices.list()) if (device.passkey === handle) revoke(device.id);
      return true;
    },
    devices() {
      const online = new Set([...streams.values()].map((s) => s.device));
      return devices.list().map((client) => ({ ...client, online: online.has(client.id) }));
    },
    get status() {
      return `${devices.size ? `paired · ${devices.size} browser${devices.size === 1 ? '' : 's'}` : 'no paired browsers'} · ${origin || 'starting'}`;
    },
    get closed() {
      return closed;
    },
  };
}
