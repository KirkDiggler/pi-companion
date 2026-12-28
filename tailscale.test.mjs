import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { startPhone } from './phone.mjs';

const dns = 'castle.example.ts.net',
  origin = 'https://' + dns;
const status = {
  BackendState: 'Running',
  Self: { DNSName: dns + '.', Online: true, UserID: 1, TailscaleIPs: ['100.64.0.1'] },
  User: { 1: { LoginName: 'user@example.com' } },
  CertDomains: [dns],
};
function setup(t, data = status) {
  const root = mkdtempSync('/tmp/pi-serve-');
  const { PATH, XDG_RUNTIME_DIR } = process.env;
  t.after(() => {
    process.env.PATH = PATH;
    if (XDG_RUNTIME_DIR) process.env.XDG_RUNTIME_DIR = XDG_RUNTIME_DIR;
    else delete process.env.XDG_RUNTIME_DIR;
    rmSync(root, { recursive: true, force: true });
  });
  process.env.PATH = root + ':' + PATH;
  process.env.XDG_RUNTIME_DIR = root;
  writeFileSync(
    root + '/tailscale',
    `#!/bin/sh\n[ "$*" = 'status --json' ] || exit 1\necho '${JSON.stringify(data)}'\n`,
    { mode: 0o700 },
  );
  return root + '/pi-companion/serve.sock';
}
test('missing HTTPS certificate domain fails closed, no LAN fallback', (t) => {
  const path = setup(t, { ...status, CertDomains: [] });
  assert.throws(() => startPhone('tailscale', { platform: 'linux' }), /HTTPS certificates/);
  assert(!existsSync(path));
});
test(
  'Serve socket checks HTTPS identity and origin before normal browser authorization',
  { timeout: 5000 },
  async (t) => {
    const socketPath = setup(t),
      first = Promise.withResolvers(),
      sent = [];
    const hub = startPhone('tailscale', {
      platform: 'linux',
      report: first.resolve,
      onClose() {},
      active: () => true,
      send: (_, text) => {
        sent.push(text);
        return [202, 'sent'];
      },
    });
    t.after(() => hub.stop());
    const notice = await first.promise;
    assert(notice.startsWith(origin + '/\n'));
    assert(!notice.includes('SHA256'));
    assert.equal(statSync(process.env.XDG_RUNTIME_DIR + '/pi-companion').mode & 0o077, 0);
    function call(path = '/', headers = {}, body) {
      return new Promise((resolve, reject) => {
        const req = request(
          {
            socketPath,
            path,
            method: body === undefined ? 'GET' : 'POST',
            headers: {
              host: 'localhost',
              'x-forwarded-host': dns,
              'x-forwarded-proto': 'https',
              'tailscale-user-login': 'user@example.com',
              'content-type': 'text/plain',
              origin,
              ...headers,
            },
          },
          (res) => {
            let text = '';
            res.on('data', (c) => (text += c));
            res.on('end', () => resolve([res.statusCode, text]));
          },
        );
        req.on('error', reject);
        req.end(body);
      });
    }
    for (const bad of [
      { 'tailscale-user-login': '' },
      { 'tailscale-user-login': 'other@example.com' },
      { 'tailscale-funnel-request': '?1' },
      { 'x-forwarded-host': 'elsewhere.ts.net' },
      { 'x-forwarded-proto': 'http' },
      { origin: 'https://other.example' },
    ])
      assert.equal((await call('/', bad))[0], 403);
    assert.equal((await call())[0], 200);
    assert.equal((await call('/events'))[0], 401);
    const pin = notice.match(/PIN: (\d{10})/)[1];
    assert.equal((await call('/pair', { origin: 'https://other.example' }, pin))[0], 403);
    const [code, token] = await call('/pair', {}, pin);
    assert.equal(code, 200);
    const send = '/send/' + 'a'.repeat(36),
      auth = { authorization: 'Bearer ' + token };
    assert.equal(
      (await call(send, { ...auth, 'tailscale-user-login': 'other@example.com' }, 'no'))[0],
      403,
    );
    assert.equal((await call(send, auth, 'yes'))[0], 202);
    assert.deepEqual(sent, ['yes']);
    hub.stop();
    assert(!existsSync(socketPath));
  },
);
