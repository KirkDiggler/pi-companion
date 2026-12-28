// Loopback fixtures for Linux Serve and macOS direct HTTPS. Never invoke a real Tailscale client.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { certificate } from './host.mjs';
import { macTransport } from './mac-tailnet.mjs';
import { version } from './local.mjs';
import { createServer } from 'node:https';
import { request } from 'node:http';
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { startPhone } from './phone.mjs';
const home = mkdtempSync('/tmp/pi-travel-'),
  dns = 'castle.example.ts.net';
const direct = process.argv.includes('--mac');
let origin;
Object.assign(process.env, {
  HOME: home,
  COMPANION_HOME: home + '/data',
  PATH: home + ':' + process.env.PATH,
  XDG_RUNTIME_DIR: home,
});
const status = {
  BackendState: 'Running',
  Self: { DNSName: dns + '.', Online: true, UserID: 1, TailscaleIPs: ['100.64.1.2'] },
  Peer: { phone: { UserID: 1, InNetworkMap: true, TailscaleIPs: ['100.64.1.3'] } },
  User: { 1: { LoginName: 'owner@example.com' } },
  CertDomains: [dns],
};
writeFileSync(home + '/tailscale', `#!/bin/sh\necho '${JSON.stringify(status)}'\n`, {
  mode: 0o700,
});
const socketPath = home + '/pi-companion/serve.sock';
const tls = await certificate(dns);
const links = { utun2: [{ address: '100.64.1.2', internal: false }] };
writeFileSync(home + '/fixture.pem', tls.cert + '\n' + tls.key, { mode: 0o600 });
writeFileSync(
  home + '/cert-cli',
  `#!/bin/sh\n[ "$*" = 'cert --cert-file=- --key-file=- --min-validity=168h ${dns}' ] || exit 1\nexec /bin/cat "$HOME/fixture.pem"\n`,
  { mode: 0o700 },
);
let backend;
function macBackend(port) {
  backend = macTransport(status, links, port, home + '/cert-cli');
  return {
    ...backend,
    address: '127.0.0.1',
    refresh: async () => backend.replace(status, links),
    accepts: (req) =>
      backend.accepts({
        headers: req.headers,
        socket: { localAddress: '100.64.1.2', remoteAddress: '100.64.1.3' },
      }),
  };
}
const proxy = createServer(tls, (req, res) => {
  const peer = request(
    {
      socketPath,
      path: req.url,
      method: req.method,
      headers: {
        ...req.headers,
        host: 'localhost',
        'x-forwarded-host': dns,
        'x-forwarded-proto': 'https',
        'tailscale-user-login': 'owner@example.com',
      },
    },
    (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
      r.on('error', () => res.destroy());
    },
  );
  peer.on('error', () => res.destroy());
  res.on('close', () => peer.destroy());
  req.pipe(peer);
});
let browser, hub;
const clock = Date.now;
let elapsed = 0;
Date.now = () => clock() + elapsed;
async function start() {
  let notice = false;
  hub = startPhone('tailscale', {
    travel: true,
    platform: direct ? 'darwin' : 'linux',
    macBackend,
    report: () => {
      notice = true;
    },
    snapshot: () => ({ sessions: [], work: [], version }),
    onClose() {},
  });
  for (let i = 0; i < 100 && !hub.status.includes(origin); i++) await sleep(25);
  assert(hub.status.includes(origin));
  assert.equal(existsSync(socketPath), !direct);
  assert(!notice, 'travel mode should not issue a PIN on startup');
}
try {
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  const port = proxy.address().port;
  if (direct) {
    await new Promise((resolve) => proxy.close(resolve));
    process.env.PI_COMPANION_PORT = String(port);
  }
  origin = 'https://' + dns + (direct ? ':' + port : '');
  await start();
  browser = await chromium.launch({
    executablePath:
      process.env.CHROME ||
      (process.platform === 'darwin'
        ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
        : '/usr/bin/google-chrome'),
    args: ['--no-proxy-server', `--host-resolver-rules=MAP ${dns} 127.0.0.1:${port}`],
  });
  const page = await browser.newPage({
    ignoreHTTPSErrors: true,
    viewport: { width: 390, height: 820 },
  });
  page.setDefaultTimeout(6000);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  await page.goto(origin);
  await page.locator('#unlock').waitFor();
  await page.fill('#pin', hub.pair().match(/PIN: (\d+)/)[1]);
  await page.click('#pair button[type=submit]');
  await page.locator('#dashboard').waitFor();
  assert(await page.isHidden('#createPasskey'));
  hub.trust('1');
  await page.click('#createPasskey');
  await page.getByText('Passkey saved.', { exact: true }).waitFor();
  assert.equal(hub.passkeys().length, 1);
  const handle = hub.passkeys()[0].handle;
  assert.match(hub.passkeys()[0].label, /Chrome/);
  console.log('PASS desktop grant, PIN and verified discoverable credential');
  elapsed += 72 * 3600000;
  if (direct) backend.replace(status, links);
  hub.broadcast(null);
  await page.locator('#unlock').waitFor();
  assert(!hub.closed);
  assert.equal(hub.devices().length, 0);
  await page.click('#unlock');
  await page.locator('#dashboard').waitFor();
  assert.throws(() => hub.trust('2'));
  console.log('PASS three days away, idle lock, unlock without PIN, no self-enrollment');
  hub.stop();
  await sleep(150);
  await start();
  await page.goto(origin);
  await page.locator('#unlock').waitFor();
  await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: false });
  await page.click('#unlock');
  await page.locator('#pair output:not(:empty)').waitFor();
  assert.equal(hub.devices().length, 0);
  await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: true });
  await page.click('#unlock');
  await page.locator('#dashboard').waitFor();
  assert.equal(hub.devices().length, 1);
  const other = await browser.newPage({ ignoreHTTPSErrors: true });
  other.setDefaultTimeout(6000);
  const second = await other.context().newCDPSession(other);
  await second.send('WebAuthn.enable');
  await second.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  await other.goto(origin);
  await other.fill('#pin', hub.pair().match(/PIN: (\d+)/)[1]);
  await other.click('#pair button[type=submit]');
  await other.locator('#dashboard').waitFor();
  hub.trust('2');
  await other.click('#createPasskey');
  await other.getByText('Passkey saved.', { exact: true }).waitFor();
  assert.equal(hub.passkeys().length, 2);
  hub.forget(handle);
  await page.locator('#unlock').waitFor();
  assert.equal(hub.devices().length, 1);
  assert(await other.isVisible('#dashboard'));
  assert.equal(hub.passkeys().length, 1);
  hub.revoke('2');
  await other.locator('#unlock').waitFor();
  assert.equal(hub.devices().length, 0);
  console.log('PASS forgetting one credential leaves the other browser authorized');
  await page.click('#unlock');
  await page.locator('#pair output:not(:empty)').waitFor();
  assert.equal(hub.devices().length, 0);
  console.log(
    'PASS restart, refusal without verification, credential revocation closes stream and blocks return',
  );
} finally {
  await browser?.close();
  hub?.stop();
  proxy.close();
  proxy.closeAllConnections();
  rmSync(home, { recursive: true, force: true });
}
