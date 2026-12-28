import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createPrivateKey, X509Certificate } from 'node:crypto';
import { certificate, desktopOpener, lockHub } from './host.mjs';

test('desktop opener and in-memory IP certificate work without an openssl CLI', async (t) => {
  assert.equal(desktopOpener('darwin'), '/usr/bin/open');
  assert.equal(desktopOpener('linux'), 'xdg-open');
  const path = process.env.PATH;
  t.after(() => (process.env.PATH = path));
  process.env.PATH = '/nonexistent';
  const host = '192.168.1.10';
  const tls = await certificate(host);
  const cert = new X509Certificate(tls.cert);
  assert(cert.checkPrivateKey(createPrivateKey(tls.key)));
  assert.equal(cert.fingerprint256, tls.fingerprint);
  assert.equal(cert.checkIP(host), host);
  assert(!cert.checkIP('127.0.0.1'));
  assert(!cert.ca);
  assert(cert.keyUsage.includes('1.3.6.1.5.5.7.3.1'));
  assert.notEqual((await certificate(host)).fingerprint, tls.fingerprint);
});

test(
  'native hub lock has only one winner and the kernel releases it on crash',
  { timeout: 12000 },
  async (t) => {
    const dir = mkdtempSync('/tmp/pc-lock-');
    const lock = dir + '/hub.sock.lock';
    const script = `import {lockHub} from './host.mjs'; if(!lockHub(process.argv[1])) process.exit(2); console.log('acquired');setInterval(()=>{},1000);`;
    const children = Array.from({ length: 3 }, () =>
      spawn(process.execPath, ['--input-type=module', '-e', script, lock], {
        stdio: ['ignore', 'pipe', 'inherit'],
      }),
    );
    t.after(() => {
      for (const child of children) child.kill();
      rmSync(dir, { recursive: true, force: true });
    });
    const outcomes = await Promise.all(
      children.map((child) =>
        Promise.race([
          once(child.stdout, 'data').then(() => true),
          once(child, 'exit').then(([code]) => {
            if (code !== null) assert.equal(code, 2);
            return false;
          }),
        ]),
      ),
    );
    assert.equal(outcomes.filter(Boolean).length, 1);
    assert.equal(lockHub(lock), false);
    const winner = children[outcomes.indexOf(true)];
    const exited = once(winner, 'exit');
    winner.kill('SIGKILL');
    await exited;
    assert.equal(lockHub(lock), true);
  },
);
