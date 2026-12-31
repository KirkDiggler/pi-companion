import { test } from 'node:test';
import assert from 'node:assert/strict';
import { observeJobs } from './observed-jobs.mjs';

function harness(owner = 'owner') {
  const listeners = new Map();
  const events = {
    on(name, fn) {
      listeners.set(name, fn);
      return () => listeners.delete(name);
    },
  };
  const changes = [];
  const cleanup = observeJobs(events, owner, (row) => changes.push(row));
  const emit = (name, payload) => listeners.get(`subagent:async-${name}`)?.(payload);
  return { emit, changes, cleanup, listeners };
}
const metric = (row, label) => row.metrics.find((item) => item.label === label)?.value;

test('observes matching events and produces only safe display data', () => {
  const h = harness();
  h.emit('started', { sessionId: 'other', id: 'secret-id', agent: 'worker' });
  assert.equal(h.changes.length, 0);
  h.emit('started', { sessionId: 'owner', id: 'secret-id', agent: 'worker', mode: '/secret/path' });
  assert.deepEqual(h.changes.at(-1), {
    title: 'Observed jobs',
    state: 'live',
    metrics: [
      { label: 'pending', value: 1, tone: 'busy' },
      { label: 'ended', value: 0, tone: 'plain' },
    ],
    rows: [
      {
        slot: 1,
        name: 'Worker',
        state: 'Pending',
        fields: ['Job 1', 'Start seen'],
        info: 'Only events seen since this session connected. Pending means no end was seen; starts and finishes can be missed. One job may contain multiple workers.',
        done: false,
        warning: false,
      },
    ],
  });
  h.emit('complete', { sessionId: 'owner', runId: 'secret-id', success: true });
  const row = h.changes.at(-1);
  assert.equal(metric(row, 'pending'), undefined);
  assert.equal(metric(row, 'ended'), 1);
  assert.equal(row.rows[0].done, true);
  assert.doesNotMatch(JSON.stringify(h.changes), /secret|path|owner/);
});

test('deduplicates starts and completions, accepts completion id fallback', () => {
  const h = harness();
  const start = { sessionId: 'owner', id: 'one', agent: 'scout' };
  const end = { sessionId: 'owner', id: 'one', success: false };
  h.emit('started', start);
  h.emit('started', start);
  h.emit('complete', end);
  h.emit('complete', end);
  assert.equal(h.changes.length, 2);
  assert.equal(metric(h.changes.at(-1), 'ended'), 1);
  assert.equal(h.changes.at(-1).rows[0].name, 'Scout');
  assert.equal(h.changes.at(-1).rows[0].state, 'Failed');
  assert.equal(h.changes.at(-1).rows[0].warning, true);
});

test('unmatched completions are explicit and never invent pending work', () => {
  const h = harness();
  h.emit('complete', { sessionId: 'owner', runId: 'late', success: true });
  let row = h.changes.at(-1);
  assert.equal(metric(row, 'pending'), undefined);
  assert.equal(metric(row, 'unmatched'), 1);
  assert.equal(metric(row, 'ended'), 1);
  h.emit('complete', { sessionId: 'owner', runId: 'late', success: true });
  assert.equal(h.changes.length, 1);
  h.emit('started', { sessionId: 'owner', id: 'late', agent: 'reviewer' });
  row = h.changes.at(-1);
  assert.equal(metric(row, 'pending'), undefined);
  assert.equal(metric(row, 'unmatched'), undefined);
  assert.equal(metric(row, 'ended'), 1);
  assert.equal(row.rows[0].name, 'Reviewer');
});

test('strict ownership and role allowlist; cleanup unsubscribes idempotently', () => {
  for (const owner of ['', null, undefined, 42]) {
    const h = harness(owner);
    h.emit('started', { sessionId: owner, id: 'a', agent: 'worker' });
    assert.equal(h.changes.length, 0);
    h.cleanup();
  }
  const h = harness();
  h.emit('started', { sessionId: 'owner', id: 'a', agent: 'worker /home/secret' });
  h.emit('started', { sessionId: 'owner', id: 'b', agent: 'reviewer' });
  assert.equal(h.changes.at(-1).rows[0].name, 'Job');
  assert.equal(h.changes.at(-1).rows[1].name, 'Reviewer');
  assert.doesNotMatch(JSON.stringify(h.changes), /secret/);
  h.cleanup();
  h.cleanup();
  assert.equal(h.listeners.size, 0);
  h.emit('complete', { sessionId: 'owner', id: 'a' });
  assert.equal(h.changes.length, 2);
});

test('a new start stays visible after 24 older completions', () => {
  const events = new Map();
  let display;
  const stop = observeJobs(
    {
      on(name, fn) {
        events.set(name, fn);
        return () => events.delete(name);
      },
    },
    'owner',
    (d) => (display = d),
  );
  for (let n = 0; n < 24; n++)
    events.get('subagent:async-complete')({ sessionId: 'owner', runId: String(n) });
  events.get('subagent:async-started')({ sessionId: 'owner', id: 'new', agent: 'worker' });
  assert.equal(display.rows[0].slot, 25);
  assert.equal(display.rows[0].state, 'Pending');
  stop();
});

test('retention is bounded, overflow is honest, and rows and values are bounded', () => {
  const h = harness();
  for (let i = 0; i < 1000; i++) {
    h.emit('started', { sessionId: 'owner', id: `id-${i}`, agent: 'worker' });
    if (i !== 0) h.emit('complete', { sessionId: 'owner', id: `id-${i}`, success: true });
  }
  let row = h.changes.at(-1);
  assert.ok(row.rows.length <= 24);
  assert.ok(metric(row, 'overflow') > 0);
  assert.ok(
    row.metrics.every((item) => Number.isInteger(item.value) && item.value >= 0 && item.value <= 999999),
  );
  const n = h.changes.length;
  h.emit('started', { sessionId: 'owner', id: 'id-999', agent: 'worker' });
  h.emit('complete', { sessionId: 'owner', id: 'id-999', success: true });
  assert.equal(h.changes.length, n);
  // Previously retained IDs still deduplicate and can transition after overflow.
  h.emit('started', { sessionId: 'owner', id: 'id-0', agent: 'worker' });
  assert.equal(h.changes.length, n);
  h.emit('complete', { sessionId: 'owner', id: 'id-0', success: true });
  row = h.changes.at(-1);
  assert.equal(metric(row, 'pending'), undefined);
  assert.ok(metric(row, 'overflow') > 0);
});

test('rejects malformed payloads and oversized identifiers without exposing them', () => {
  const h = harness();
  for (const payload of [null, {}, { sessionId: 'owner', id: '' }, { sessionId: 'owner', id: 5 }])
    h.emit('started', payload);
  assert.equal(h.changes.length, 0);
  h.emit('started', { sessionId: 'owner', id: 's'.repeat(10000), agent: 'worker' });
  assert.ok(metric(h.changes.at(-1), 'overflow') > 0);
  assert.doesNotMatch(JSON.stringify(h.changes), /ssss/);
});

test('rolls back the first subscription if the second fails', () => {
  let unsubscribed = false;
  const events = {
    on(name) {
      if (name.endsWith('complete')) throw new Error('subscribe failed');
      return () => {
        unsubscribed = true;
      };
    },
  };
  assert.throws(() => observeJobs(events, 'owner', () => {}), /subscribe failed/);
  assert.equal(unsubscribed, true);
});
