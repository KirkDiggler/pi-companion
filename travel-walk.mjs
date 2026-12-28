// Local HTTPS test proxy only: no actual Serve, network settings or Pi credentials.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:https';
import { request } from 'node:http';
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { startPhone } from './phone.mjs';
const home = mkdtempSync('/tmp/pi-travel-'),
  dns = 'castle.example.ts.net',
  origin = 'https://' + dns;
Object.assign(process.env, {
  HOME: home,
  COMPANION_HOME: home + '/data',
  PATH: home + ':' + process.env.PATH,
  XDG_RUNTIME_DIR: home,
});
const status = {
  BackendState: 'Running',
  Self: { DNSName: dns + '.', Online: true, UserID: 1 },
  User: { 1: { LoginName: 'owner@example.com' } },
  CertDomains: [dns],
};
writeFileSync(home + '/tailscale', `#!/bin/sh\necho '${JSON.stringify(status)}'\n`, { mode: 0o700 });
const socketPath = home + '/pi-companion/serve.sock';
const pem = execFileSync(
  'openssl',
  [
    'req',
    '-x509',
    '-newkey',
    'ec',
    '-pkeyopt',
    'ec_paramgen_curve:P-256',
    '-nodes',
    '-days',
    '1',
    '-subj',
    '/CN=' + dns,
    '-keyout',
    '-',
    '-out',
    '-',
  ],
  { stdio: ['ignore', 'pipe', 'pipe'] },
);
const proxy = createServer({ key: pem, cert: pem }, (req, res) => {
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
    report: () => {
      notice = true;
    },
    snapshot: () => ({ sessions: [], work: [], version: '0.5.0' }),
    onClose() {},
  });
  for (let i = 0; i < 100 && !existsSync(socketPath); i++) await sleep(20);
  await sleep(70);
  assert(!notice, 'travel mode should not issue a PIN on startup');
}
try {
  await start();
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  browser = await chromium.launch({
    executablePath: process.env.CHROME || '/usr/bin/google-chrome',
    args: ['--no-proxy-server', `--host-resolver-rules=MAP ${dns} 127.0.0.1:${proxy.address().port}`],
  });
  const page = await browser.newPage({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 820 } });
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
