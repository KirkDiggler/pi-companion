import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { Passkeys } from './passkeys.mjs';
const dns = 'desktop.example.ts.net',
  owner = 'owner@example.com';
function setup(t) {
  const dir = mkdtempSync('/tmp/pi-key-');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, keys: new Passkeys(dir, dns, owner) };
}
test('registration requires an unexpired PIN-browser grant and challenge, bound to one client', async (t) => {
  const { keys } = setup(t);
  const a = { id: '1' },
    b = { id: '2' };
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  await assert.rejects(keys.begin('register', a));
  assert.throws(() => keys.grant({ id: '3', passkey: '7' }));
  keys.grant(a);
  await assert.rejects(keys.begin('register', b));
  const { ticket, options } = await keys.begin('register', a);
  assert.equal(options.authenticatorSelection.userVerification, 'required');
  assert.equal(options.authenticatorSelection.residentKey, 'required');
  assert.equal(options.rp.id, dns);
  await assert.rejects(
    keys.finish('register', b, ticket, {}, () => true),
    /expired/,
  );
  now += 301000;
  await assert.rejects(keys.begin('register', a));
});
test('login is single-use, bounded, and never accepts missing or stale verification', async (t) => {
  const { keys } = setup(t);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const first = await keys.begin('unlock');
  assert.equal(first.options.userVerification, 'required');
  await assert.rejects(keys.finish('unlock', undefined, first.ticket, {}, () => true));
  await assert.rejects(
    keys.finish('unlock', undefined, first.ticket, {}, () => true),
    /expired/,
  );
  const second = await keys.begin('unlock');
  now += 121000;
  await assert.rejects(
    keys.finish('unlock', undefined, second.ticket, {}, () => true),
    /expired/,
  );
  for (let i = 0; i < 32; i++) await keys.begin('unlock');
  await assert.rejects(keys.begin('unlock'));
});
test('owner changes, unexpected origins and invalid storage fail closed', (t) => {
  const { dir } = setup(t);
  assert.equal(statSync(dir + '/passkeys.json').mode & 0o777, 0o600);
  assert.throws(() => new Passkeys(dir, dns, 'someone@example.com'));
  assert.throws(() => new Passkeys(dir, 'other.example.ts.net', owner));
  writeFileSync(dir + '/passkeys.json', '{}');
  assert.throws(() => new Passkeys(dir, dns, owner));
});
