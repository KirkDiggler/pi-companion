import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { read, save, currentRevision } from './artifact.mjs';

test('revisions survive, reject stale writers and cannot be fetched via another session', async (t) => {
  process.env.COMPANION_HOME = await mkdtemp(join(tmpdir(), 'companion-doc-'));
  t.after(() => rm(process.env.COMPANION_HOME, { recursive: true, force: true }));
  const a = '11111111-1111-1111-1111-111111111111',
    b = '22222222-2222-2222-2222-222222222222';
  assert.equal((await read(a)).text, '');
  assert.equal(await currentRevision(a), '');
  const one = await save(a, 'new', '# Version one', 'Start');
  assert.equal(await currentRevision(a), one);
  await assert.rejects(save(a, 'new', 'wrong', 'overwrite'));
  const writes = await Promise.allSettled(['a', 'b'].map((s) => save(a, one, s, 'edit ' + s)));
  assert.equal(writes.filter((x) => x.status === 'fulfilled').length, 1);
  const doc = await read(a);
  assert.equal(await currentRevision(a), doc.current);
  assert.equal(doc.revisions.length, 2);
  assert.equal(doc.text, writes[0].status === 'fulfilled' ? 'a' : 'b');
  assert.equal((await read(a, one)).text, '# Version one');
  await save(b, 'new', 'other', 'other');
  await assert.rejects(read(b, one));
  await assert.rejects(read(a, 'HEAD'));
  await assert.rejects(read('../private'));
});
