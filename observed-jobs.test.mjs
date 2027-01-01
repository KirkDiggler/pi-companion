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

test('uses explicit public labels and joins out-of-order terminal metadata by identity only', () => {
  const h = harness();
  const labels = ['Public: Check Pi usage | Identify per-call counts', 'Public: Check grouping'];
  h.cleanup.tool({
    type: 'tool_execution_start',
    toolName: 'subagent',
    toolCallId: 'pair',
    args: { tasks: labels.map((label) => ({ label })) },
  });
  const start = (id, description) =>
    h.emit('started', { sessionId: 'owner', id, agent: 'scout', description, task: 'PRIVATE' });
  start('first', labels[0]);
  start('second', labels[1]);
  start('third', 'Public: PRIVATE');
  assert.equal(h.changes.at(-1).rows[0].purpose, 'Check Pi usage');
  assert.equal(h.changes.at(-1).rows[0].info, 'Identify per-call counts');
  for (const id of ['second', 'first'])
    h.emit('complete', { sessionId: 'owner', id, success: id === 'first' });
  const results = [
    {
      runId: 'first',
      model: 'openai-codex/gpt-5.6-luna',
      usage: { input: 6740, output: 2093, cacheRead: 26458, turns: 6 },
      finalOutput: 'PRIVATE',
    },
    { runId: 'second', usage: { input: 3195, output: 495, turns: 2 } },
  ];
  const trace = [
    { runId: 'second', durationMs: 12553, label: labels[1] },
    { runId: 'first', durationMs: 43633, label: labels[0] },
  ];
  h.cleanup.tool({
    type: 'tool_execution_end',
    toolName: 'subagent',
    toolCallId: 'pair',
    result: { details: { results, workflow: { trace } } },
  });
  const snap = h.changes.at(-1),
    first = snap.rows.find((r) => r.slot === 1),
    second = snap.rows.find((r) => r.slot === 2);
  assert.deepEqual(first.fields, [
    'Luna 5.6',
    '44s',
    '6 turns',
    '6,740 input',
    '2,093 output',
    '26,458 cache read',
  ]);
  assert.deepEqual(second.fields, ['13s', '2 turns', '3,195 input', '495 output']);
  assert.equal(metric(snap, 'failed'), 1);
  assert.doesNotMatch(JSON.stringify(h.changes), /PRIVATE|runId|first|second|third/);
});

test('detached workflow keeps approved captions for delayed children only within their parent', () => {
  const h = harness();
  const start = (id, props) => h.emit('started', { sessionId: 'owner', id, ...props });
  const labels = ['Public: Check usage | Compare totals', 'Public: Check calls'];
  function launch(runId, captions) {
    const call = { toolName: 'subagent', toolCallId: `launch-${runId}` };
    h.cleanup.tool({
      ...call,
      type: 'tool_execution_start',
      args: { tasks: captions.map((label) => ({ label, task: 'PRIVATE' })) },
    });
    // The first parent can only be correlated through the launch receipt.
    start(runId, { mode: 'workflow', toolCallId: runId === 'first' ? undefined : call.toolCallId });
    h.cleanup.tool({
      ...call,
      type: 'tool_execution_end',
      result: {
        details: { mode: 'workflow', runId, asyncId: runId, toolCallId: call.toolCallId, results: [] },
      },
    });
  }
  launch('first', labels);
  launch('second', ['Public: Other work']);
  const child = (id, parentWorkflowRunId, description) =>
    start(id, {
      agent: 'worker',
      mode: 'single',
      parentWorkflowRunId,
      description,
      toolCallId: `child-${id}`,
    });
  child('b', 'first', labels[1]);
  child('wrong', 'second', labels[0]);
  child('a', 'first', labels[0]);
  child('c', 'second', 'Public: Other work');
  const rows = h.changes.at(-1).rows;
  assert.deepEqual(
    rows.map((r) => r.purpose),
    [undefined, undefined, 'Check calls', undefined, 'Check usage', 'Other work'],
  );
  assert.equal(rows[4].info, 'Compare totals');
  assert.equal(rows[0].name, 'Workflow');
  assert.equal(rows[1].name, 'Workflow');
  h.emit('complete', { sessionId: 'owner', runId: 'first', success: true });
  child('late', 'first', labels[1]);
  assert.equal(h.changes.at(-1).rows.find((r) => r.slot === 7).purpose, undefined);
  assert.doesNotMatch(JSON.stringify(h.changes), /PRIVATE|launch-|child-|first|second/);
});

for (const order of ['parent child receipt', 'receipt parent child']) {
  test(`detached caption ordering: ${order}`, () => {
    const h = harness();
    const label = 'Public: Verify reconnect';
    const call = { toolName: 'subagent', toolCallId: 'launch' };
    h.cleanup.tool({ ...call, type: 'tool_execution_start', args: { tasks: [{ label }] } });
    const actions = {
      parent: () => h.emit('started', { sessionId: 'owner', mode: 'workflow', id: 'outer' }),
      child: () =>
        h.emit('started', {
          sessionId: 'owner',
          id: 'inner',
          parentWorkflowRunId: 'outer',
          description: label,
        }),
      receipt: () =>
        h.cleanup.tool({
          ...call,
          type: 'tool_execution_end',
          result: {
            details: {
              mode: 'workflow',
              runId: 'outer',
              asyncId: 'outer',
              toolCallId: 'launch',
              results: [],
            },
          },
        }),
    };
    for (const step of order.split(' ')) actions[step]();
    assert.equal(h.changes.at(-1).rows[1].purpose, 'Verify reconnect');
  });
}

test('detached jobs can share a public caption without inventing usage', () => {
  const h = harness();
  const label = 'Public: Check reconnect';
  for (const toolCallId of ['a', 'b']) {
    h.cleanup.tool({ type: 'tool_execution_start', toolName: 'subagent', toolCallId, args: { label } });
  }
  for (const toolCallId of ['b', 'a']) {
    const id = `run-${toolCallId}`;
    h.emit('started', { sessionId: 'owner', id, toolCallId, description: label });
    h.cleanup.tool({
      type: 'tool_execution_end',
      toolName: 'subagent',
      toolCallId,
      result: { details: { runId: id, results: [] } },
    });
    h.emit('complete', { sessionId: 'owner', id, runId: id, success: true });
  }
  for (const row of h.changes.at(-1).rows) {
    assert.equal(row.purpose, 'Check reconnect');
    assert.equal(row.done, true);
    assert.deepEqual(row.fields, [`Job ${row.slot}`, 'Start seen']);
  }
});

test('no matching result is better than borrowing another job’s data', () => {
  const h = harness();
  const ev = { toolName: 'subagent', toolCallId: 'call' };
  h.cleanup.tool({ ...ev, type: 'tool_execution_start', args: { label: 'Private title' } });
  h.emit('started', { sessionId: 'owner', id: 'job', description: 'Private title' });
  const result = { runId: 'job', usage: { input: 555 }, model: 'Private model' };
  h.cleanup.tool({
    ...ev,
    type: 'tool_execution_end',
    result: { details: { results: [result, result, { ...result, runId: 'not ours' }] } },
  });
  assert.doesNotMatch(JSON.stringify(h.changes), /Private|555/);
});

test('observes matching events and produces only safe display data', () => {
  const h = harness();
  h.emit('started', { sessionId: 'other', id: 'secret-id', agent: 'worker' });
  assert.equal(h.changes.length, 0);
  h.emit('started', { sessionId: 'owner', id: 'secret-id', agent: 'worker', mode: '/secret/path' });
  assert.deepEqual(h.changes.at(-1), {
    title: 'Observed jobs',
    info: 'Only events seen since this session connected. Pending means no end was seen; starts and finishes can be missed. One job may contain multiple workers.',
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
