import test from 'node:test';
import assert from 'node:assert/strict';
import { macIdentity, macTransport, parseCertificate, cliPath } from './mac-tailnet.mjs';
import { certificate } from './host.mjs';
const dns = 'desktop.example.ts.net',
  address = '100.64.1.2',
  peer = '100.64.1.3';
const nic = { utun7: [{ address, internal: false }] };
const state = {
  BackendState: 'Running',
  Self: { Online: true, DNSName: dns + '.', UserID: 10, TailscaleIPs: [address] },
  CertDomains: [dns],
  User: { 10: { LoginName: 'owner@example.com' } },
  Peer: { phone: { UserID: 10, InNetworkMap: true, TailscaleIPs: [peer] } },
};
test('Mac host requires its own Tailscale tunnel and HTTPS identity; no LAN or wildcard fallback', () => {
  assert.equal(macIdentity(state, nic).address, address);
  for (const interfaces of [{}, { en0: nic.utun7 }, { utun1: [{ address: peer }] }])
    assert.throws(() => macIdentity(state, interfaces));
  for (const patch of [
    { BackendState: 'Stopped' },
    { Self: { ...state.Self, Tags: ['tag:test'] } },
    { CertDomains: [] },
    { Self: { ...state.Self, TailscaleIPs: ['192.168.1.1'] } },
  ])
    assert.throws(() => macIdentity({ ...state, ...patch }, nic));
  assert.equal(
    cliPath(() => false),
    'tailscale',
  );
  assert.equal(
    cliPath(() => true),
    '/Applications/Tailscale.app/Contents/MacOS/Tailscale',
  );
});
test('Mac transport checks the actual peer, not forwarded identity; changed identity and stale status fail closed', (t) => {
  const now = Date.now();
  let time = now;
  t.mock.method(Date, 'now', () => time);
  const data = structuredClone(state);
  const mac = macTransport(data, nic, 8443);
  const req = {
    socket: { remoteAddress: peer, localAddress: address },
    headers: { host: dns + ':8443' },
  };
  assert.equal(mac.origin, 'https://' + dns + ':8443');
  assert(mac.accepts(req));
  time += 31000;
  assert(!mac.accepts(req));
  mac.replace(state, nic);
  assert(mac.accepts(req));
  assert(!mac.accepts({ ...req, socket: { ...req.socket, localAddress: '127.0.0.1' } }));
  for (const h of [
    { host: dns },
    { 'tailscale-funnel-request': '?1' },
    { 'x-forwarded-for': peer },
    { 'tailscale-user-login': 'owner@example.com' },
  ])
    assert(!mac.accepts({ ...req, headers: { ...req.headers, ...h } }));
  for (const ip of ['127.0.0.1', '192.168.1.1', '100.64.1.9'])
    assert(!mac.accepts({ ...req, socket: { ...req.socket, remoteAddress: ip } }));
  for (const patch of [
    { UserID: 11 },
    { Tags: ['tag:server'] },
    { Expired: true },
    { InNetworkMap: false },
  ]) {
    const bad = structuredClone(state);
    Object.assign(bad.Peer.phone, patch);
    mac.replace(bad, nic);
    assert(!mac.accepts(req));
  }
  mac.replace(state, nic);
  assert(mac.accepts(req));
  assert.throws(() =>
    mac.replace({ ...state, User: { 10: { LoginName: 'other@example.com' } } }, nic),
  );
  assert(!mac.accepts(req));
});
test('certificate must have the right DNS name, validity and key; invalid CLI output is never echoed', async () => {
  const first = await certificate(dns),
    second = await certificate(dns);
  assert(parseCertificate(first.cert + '\n' + first.key, dns).key);
  for (const pem of [second.cert + '\n' + first.key, 'sensitive placeholder', first.cert])
    assert.throws(() => parseCertificate(pem, dns), /^Error: Invalid Tailscale certificate$/);
  assert.throws(() => parseCertificate(first.cert + '\n' + first.key, 'elsewhere.example.ts.net'));
});
