import test from 'node:test';
import assert from 'node:assert/strict';
import { activity } from './activity.mjs';

test('tracks concurrent calls without publishing arguments, names, IDs or result text', () => {
  const a = activity();
  a.start('secret-id', 'bash');
  a.start('other-id', 'update_page');
  assert.deepEqual(a.view(), { active: ['Tool 1', 'Page update 2'], latest: null });
  a.end('secret-id', true);
  assert.deepEqual(a.view(), { active: ['Page update 2'], latest: 'Tool failed' });
  a.end('other-id', false);
  assert.deepEqual(a.view(), { active: [], latest: 'Page update outcome unknown' });
});

test('simultaneous generic calls have distinct stable public numbers', () => {
  const a = activity();
  a.start('secret-one', 'bash');
  a.start('secret-two', 'read');
  assert.deepEqual(a.view().active, ['Tool 1', 'Tool 2']);
  a.end('secret-one', false);
  assert.deepEqual(a.view().active, ['Tool 2']);
});

test('only an explicit artifact acknowledgement establishes landed, unchanged or failed', () => {
  const a = activity();
  for (const [name, ack, expected] of [
    ['update_page', true, 'Page updated'],
    ['update_page', false, 'Page unchanged'],
    ['update_shape_map', true, 'Map updated'],
    ['update_shape_map', false, 'Map unchanged'],
    ['update_page', 'failed', 'Page update failed'],
  ]) {
    a.start('id', name);
    a.ack('id', ack);
    a.end('id', ack === 'failed');
    assert.equal(a.view().latest, expected);
  }
  a.start('id', 'update_page');
  a.end('id', true);
  assert.equal(a.view().latest, 'Page update outcome unknown');
});

test('interruptions preserve honest unknown result; later generic success does not erase it', () => {
  const a = activity();
  a.start('a', 'update_shape_map');
  a.start('b', 'read_page');
  a.interrupt();
  assert.deepEqual(a.view(), { active: [], latest: 'Map update outcome unknown' });
  a.start('c', 'bash');
  a.end('c', false);
  assert.equal(a.view().latest, 'Map update outcome unknown');
  a.reset();
  assert.deepEqual(a.view(), { active: [], latest: null });
});

test('stale and malformed acknowledgements cannot assert success', () => {
  const a = activity();
  a.ack('a', true);
  a.start('a', 'update_page');
  a.ack('a', { changed: true });
  a.end('a', false);
  assert.equal(a.view().latest, 'Page update outcome unknown');
  a.start('b', 'bash');
  a.ack('b', true);
  a.end('b', false);
  assert.equal(a.view().latest, 'Page update outcome unknown');
});
