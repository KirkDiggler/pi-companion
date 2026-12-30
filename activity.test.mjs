import test from 'node:test';
import assert from 'node:assert/strict';
import { activity } from './activity.mjs';

test('tracks concurrent calls without publishing arguments, names, IDs or result text', () => {
  const a = activity();
  a.start('secret-id', 'bash');
  a.start('other-id', 'update_page');
  assert.deepEqual(a.view(), { active: ['Tool 1', 'Page update 2'], latest: null, recent: [] });
  a.end('secret-id', true);
  assert.deepEqual(a.view(), { active: ['Page update 2'], latest: 'Tool failed', recent: ['Tool failed'] });
  a.end('other-id', false);
  assert.deepEqual(a.view(), { active: [], latest: 'Page update outcome unknown', recent: ['Page update outcome unknown', 'Tool failed'] });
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

test('interruptions preserve unknown across generic results, until an artifact result or reset', () => {
  const a = activity();
  a.start('a', 'update_shape_map');
  a.start('b', 'read_page');
  a.interrupt();
  assert.deepEqual(a.view(), { active: [], latest: 'Map update outcome unknown', recent: ['Tool outcome unknown', 'Map update outcome unknown'] });
  a.start('c', 'bash');
  a.end('c', false);
  assert.equal(a.view().latest, 'Map update outcome unknown');
  a.start('d', 'bash');
  a.end('d', true);
  assert.equal(a.view().latest, 'Map update outcome unknown');
  a.start('e', 'update_page');
  a.ack('e', true);
  a.end('e', false);
  assert.equal(a.view().latest, 'Page updated');
  a.start('f', 'bash');
  a.end('f', true);
  assert.equal(a.view().latest, 'Tool failed');
  a.reset();
  assert.deepEqual(a.view(), { active: [], latest: null, recent: [] });
  a.start('g', 'bash');
  assert.deepEqual(a.view().active, ['Tool 1']);
});

test('a generic failure cannot erase a Page unknown, and reset clears it', () => {
  const a = activity();
  a.start('page', 'update_page');
  a.end('page', true);
  a.start('tool', 'bash');
  a.end('tool', true);
  assert.equal(a.view().latest, 'Page update outcome unknown');
  a.reset();
  a.start('tool', 'bash');
  a.end('tool', true);
  assert.equal(a.view().latest, 'Tool failed');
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

test('recent activity is bounded, safe, newest first and reset with the session', () => {
  const a = activity();
  a.start('private-id', 'secret-tool-name');
  a.end('private-id', false);
  a.start('page', 'update_page');
  a.end('page', false);
  assert.deepEqual(a.view().recent, ['Page update outcome unknown', 'Tool finished']);
  for (let i = 0; i < 25; i++) {
    a.start(`private-${i}`, 'secret-tool-name');
    a.end(`private-${i}`, true);
  }
  assert.equal(a.view().recent.length, 20);
  assert(a.view().recent.every((label) => label === 'Tool failed'));
  a.reset();
  assert.deepEqual(a.view().recent, []);
});

test('interrupted calls are recorded as unknown unless explicitly acknowledged', () => {
  const a = activity();
  a.start('a', 'update_page');
  a.start('b', 'read');
  a.start('c', 'update_shape_map');
  a.ack('c', false);
  a.interrupt();
  assert.deepEqual(a.view().recent, ['Map unchanged', 'Tool outcome unknown', 'Page update outcome unknown']);
});
