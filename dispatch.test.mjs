import test from 'node:test';
import assert from 'node:assert/strict';
import { Board, command, loadWorkspace } from './dispatch.mjs';
import { mkdtempSync, writeFileSync, rmSync, chmodSync, symlinkSync } from 'node:fs';
import { sampleGap, workspace } from './fixture.mjs';
const source = { id: 'a', name: 'Preview', session: 'abc' };
test('dispatch configuration fails closed when missing, writable by others, symbolic or invalid', (t) => {
  const root = mkdtempSync('/tmp/companion-config-');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = root + '/config';
  assert.equal(loadWorkspace(file), null);
  writeFileSync(file, JSON.stringify(workspace), { mode: 0o600 });
  assert.deepEqual(loadWorkspace(file), workspace);
  symlinkSync(file, root + '/link');
  assert.equal(loadWorkspace(root + '/link'), null);
  chmodSync(file, 0o666);
  assert.equal(loadWorkspace(file), null);
  chmodSync(file, 0o600);
  for (const patch of [
    { owner: 'wrong/path' },
    { pi: 'pi' },
    { directory: '../outside' },
    { repositories: ['..'] },
    { repositories: [] },
  ]) {
    writeFileSync(file, JSON.stringify({ ...workspace, ...patch }));
    assert.equal(loadWorkspace(file), null);
  }
});
const setup = (launch = () => {}, clock = Date.now) => new Board(launch, () => {}, clock, workspace);
test('disabled unless configured and only a local allowlist can select repositories', () => {
  const disabled = new Board(
    () => assert.fail('launch'),
    () => {},
  );
  assert.throws(() => disabled.offer(source, sampleGap), /disabled/);
  assert.equal(disabled.action({ action: 'launch' }).status, 403);
  const board = setup();
  assert.throws(() => board.offer(source, { ...sampleGap, issue: 'unknown#1' }));
  assert.throws(() => board.offer(source, { ...sampleGap, consumer: 'unknown#1' }));
  const id = board.offer(source, { ...sampleGap, directory: '/tmp/untrusted', owner: 'wrong' });
  const review = board.action({ action: 'review', id });
  assert.equal(review.directory, workspace.directory);
  assert(review.brief.includes('https://github.com/example/library/issues/42'));
  assert.equal(board.list()[0].owner, 'example');
});
test('a gap cannot launch itself and the exact reviewed offer is consumed once', () => {
  const jobs = [];
  const board = setup((job) => jobs.push(job));
  const id = board.offer(source, sampleGap);
  assert.equal(board.offer(source, sampleGap), id);
  assert.equal(jobs.length, 0);
  assert.equal(board.action({ action: 'launch', id }).status, 409);
  const review = board.action({ action: 'review', id });
  assert.equal(review.status, 200);
  assert.match(review.brief, /library\/issues\/42/);
  assert.match(review.brief, /viewer\/issues\/17/);
  assert(!JSON.stringify(board.list()).includes(review.ticket));
  const submit = { action: 'launch', id, ticket: review.ticket };
  assert.equal(board.action({ ...submit, command: 'anything' }).status, 400);
  assert.equal(board.action(submit).status, 202);
  assert.equal(board.action(submit).status, 409);
  assert.equal(jobs.length, 1);
  assert.equal(board.list()[0].phase, 'Launching');
  assert.equal(board.claim({ ...source, session: 'not-the-worker' }), undefined);
  const worker = { session: jobs[0].session, id: 'new', name: 'Toolkit' };
  assert.equal(board.claim(worker), review.brief);
  assert.equal(board.claim(worker), undefined);
  assert.equal(board.list()[0].phase, 'Connected');
  board.started(worker);
  assert.equal(board.list()[0].phase, 'Started');
  assert.equal(board.report(source, 'finding', 'not the worker'), false);
  assert(board.report(worker, 'finding', 'Calculation is missing'));
  assert(board.report(worker, 'decision', 'Retain the actual roll'));
  assert(board.report(worker, 'handoff', 'Ready for a consumer check'));
  assert.equal(board.list()[0].phase, 'Handoff');
  assert.equal(board.list()[0].reports.length, 3);
  board.leave(worker);
  assert(!board.list()[0].worker);
  assert.equal(board.list()[0].phase, 'Handoff');
});
test('stale confirmation, cancellation, disconnect and renderer startup failure do not dispatch twice', () => {
  let now = 10,
    failed;
  const board = setup(
    (job, fail) => {
      failed = fail;
    },
    () => now,
  );
  const id = board.offer(source, sampleGap);
  const confirm = () => ({
    action: 'launch',
    id,
    ticket: board.action({ action: 'review', id }).ticket,
  });
  const expired = confirm();
  now += 180000;
  assert.equal(board.action(expired).status, 409);
  const cancelled = confirm();
  board.action({ ...cancelled, action: 'cancel' });
  assert.equal(board.action(cancelled).status, 409);
  const attempt = confirm();
  assert.equal(board.action(attempt).status, 202);
  failed('No terminal');
  assert.equal(board.list()[0].phase, 'Failed');
  assert.equal(board.action(attempt).status, 409);
  const retry = confirm();
  board.leave(source);
  assert.equal(board.action(retry).status, 409);
});
test('missing registration times out without automatic retries or late startup', () => {
  let job,
    now = 1;
  const board = setup(
    (j) => {
      job = j;
    },
    () => now,
  );
  const id = board.offer(source, sampleGap);
  board.action({ id, action: 'launch', ticket: board.action({ action: 'review', id }).ticket });
  now += 90000;
  board.tick();
  assert.equal(board.list()[0].phase, 'Failed');
  assert.equal(board.claim({ ...source, session: job.session }), undefined);
});
test('no user-provided shell command, file, workspace path or launch flag', () => {
  const board = setup();
  assert.throws(() => board.offer(source, { ...sampleGap, issue: '../arbitrary' }));
  const args = command(
    {
      session: 'c9ebed1a-bfd0-4ebf-8dc7-8cd72686e37a',
      name: 'library#42',
      brief: 'should never appear on the process list',
    },
    workspace,
  );
  assert.equal(args[0], workspace.konsole);
  assert(args.includes(workspace.pi));
  assert(args.includes('--separate'));
  assert(args.includes('--companion-launch'));
  assert(!args.join(' ').includes('should never'));
});
