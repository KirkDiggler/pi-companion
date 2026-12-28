import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { dashboardPort, joinHub, listenLines, version, write } from './local.mjs';

test('stable unprivileged port; no automatic fallback to a new port', () => {
  delete process.env.PI_COMPANION_PORT;
  assert.equal(dashboardPort(), 8443);
  assert.equal(dashboardPort('17431'), 17431);
  for (const bad of ['0', '443', '65536', '8443x', '-100']) assert.throws(() => dashboardPort(bad));
});
test(
  'busy port and invalid host report why and leave no unusable singleton',
  { timeout: 12000 },
  async (t) => {
    const dir = mkdtempSync('/tmp/companion-boot-');
    process.env.HOME = dir;
    process.env.XDG_RUNTIME_DIR = dir;
    const busy = createServer();
    busy.listen(0, '127.0.0.1');
    await once(busy, 'listening');
    process.env.PI_COMPANION_PORT = String(busy.address().port);
    t.after(() => {
      busy.close();
      rmSync(dir, { recursive: true, force: true });
    });
    for (const [host, expected] of [
      ['127.0.0.1', /port already in use/],
      ['0.0.0.0', /private IPv4/],
    ]) {
      const peer = await joinHub(host);
      const events = [];
      listenLines(peer, (msg) => events.push(msg));
      const close = once(peer, 'close');
      write(peer, { version, session: 'a'.repeat(36), host, history: [], state: {} });
      await close;
      await sleep(120);
      assert.match(events.map((e) => e.notice).join(' '), expected);
      await assert.rejects(joinHub(undefined, true), /No Companion/);
    }
  },
);
