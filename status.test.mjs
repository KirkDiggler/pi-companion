import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { compose } from './status.mjs';
test('row data uses approved captions, not raw provider text, and preserves missing values', () => {
  const c = compose(
    {
      foo: {
        title: 'Foo',
        metrics: [{ key: 'count', label: 'total' }],
        rows: { names: ['North'], states: ['Pending'], fields: [{ key: 'rate', label: 'rate' }] },
      },
    },
    () => {},
  );
  c.receive({
    source: 'foo',
    count: 2,
    rows: [
      { slot: 1, name: 0, state: 0, rate: null, raw: 'PRIVATE' },
      { slot: 2, name: 'PRIVATE', state: 0 },
    ],
  });
  assert.equal(c.view()[0].rows.length, 1);
  assert.equal(c.view()[0].rows[0].fields[0], 'rate unknown');
  assert(!JSON.stringify(c.view()).includes('PRIVATE'));
  c.reset();
});
const manifest = {
  weather: {
    title: 'Weather',
    metrics: [
      { key: 'clear', label: 'clear' },
      { key: 'rain', label: 'rain', detail: true },
    ],
  },
  clocks: { title: 'Clocks', metrics: [{ key: 'late', label: 'late' }] },
};
test('unfamiliar extensions, no leaked payload, replacement, removal and recovery', async () => {
  let changes = 0;
  const c = compose(manifest, () => changes++, 60);
  const push = (source, fields) => c.receive({ source, ...fields, private: 'private endpoint' });
  push('not-allowed', { clear: 44 });
  assert.deepEqual(c.view(), []);
  push('weather', { clear: 4, rain: 1 });
  push('clocks', { late: 0 });
  assert.equal(c.view()[0].metrics[1].value, 1);
  assert(!JSON.stringify(c.view()).includes('private'));
  push('weather', { clear: 4, rain: 1 });
  assert.equal(changes, 2);
  push('weather', { clear: 2 });
  assert.equal(c.view()[0].state, 'unavailable');
  push('weather', { clear: 2, rain: 0 });
  assert.equal(c.view()[1].metrics[0].value, 0);
  push('clocks', { removed: true });
  assert.equal(c.view().length, 1);
  await sleep(100);
  assert.deepEqual(c.view(), [{ title: 'Weather', state: 'stale' }]);
  push('weather', { clear: 1, rain: 0 });
  assert.equal(c.view()[0].state, 'live');
  c.reset();
  assert.deepEqual(c.view(), []);
  const before = changes;
  await sleep(85);
  assert.equal(changes, before);
});
