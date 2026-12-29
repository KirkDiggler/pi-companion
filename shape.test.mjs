import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { save, read } from './artifact.mjs';
import { publish, loadMap, point, replyToMapQuestion } from './shape.mjs';
import { mapLine } from './map-chat.mjs';
const html = await readFile(new URL('./examples/preview.html', import.meta.url), 'utf8');
test('map answers target one issued question on this branch and its reachable revision', async (t) => {
  process.env.COMPANION_HOME = await mkdtemp(join(tmpdir(), 'companion-map-'));
  t.after(() => rm(process.env.COMPANION_HOME, { recursive: true, force: true }));
  const session = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    other = 'b'.repeat(36);
  const revision = await publish(session, 'new', html, 'First');
  const ask = { panel: 'preview', anchor: 'document--reader', kind: 'question', text: 'Why?' };
  const text = await point(session, revision, ask);
  const questionId = text.match(/ · questionId: ([a-f0-9-]{36})\n/)?.[1];
  assert(questionId, 'Include a full question ID in Pi’s prompt');
  assert(!(await point(session, revision, ask)).includes(questionId));
  const decision = await point(session, revision, { ...ask, kind: 'decision' });
  assert(decision.startsWith(`Map decision · ${revision} / preview / document--reader\n`));
  assert(!decision.includes('questionId'));

  const message = {
    role: 'custom',
    customType: 'companion-map-question',
    content: text,
    details: { session },
  };
  const line = mapLine(message, session);
  assert.equal(line.mapQuestion.questionId, questionId);
  assert.equal(line.text, 'Why?');
  assert.equal(mapLine(message, other)?.mapQuestion, undefined);
  assert.equal(mapLine({ role: 'user', content: text }, session), undefined);
  assert.equal(mapLine({ ...message, content: decision }, session)?.mapQuestion, undefined);
  const args = { questionId, answer: '  A <literal> answer.  ' };
  await publish(session, revision, html.replaceAll('Reader', 'Viewer'), 'Later');
  const mapReply = await replyToMapQuestion(session, [line], args);
  assert.equal(mapReply.answer, args.answer.trim());
  assert.equal(mapReply.revision, revision);
  assert.equal(mapReply.questionId, questionId);
  assert(mapReply.replyId && mapReply.replyId !== questionId);
  const receipt = {
    role: 'toolResult',
    toolName: 'reply_to_map_question',
    isError: false,
    details: { mapReply },
  };
  const answer = mapLine(receipt, session);
  assert.equal(answer.role, 'assistant');
  assert.equal(answer.mapReply.questionId, questionId);
  assert.equal(answer.text, args.answer.trim());
  assert.equal(mapLine(receipt, other), undefined);
  assert.equal(mapLine({ ...receipt, isError: true }, session), undefined);
  assert.equal(mapLine({ ...receipt, toolName: 'other' }, session), undefined);
  assert.equal(mapLine({ ...receipt, role: 'assistant' }, session), undefined);
  assert.equal(mapLine({ ...receipt, details: {} }, session), undefined);
  for (const change of [
    { replyId: '' },
    { panel: undefined },
    { answer: null },
    { revision: '' },
  ]) {
    const malformed = { ...receipt, details: { mapReply: { ...mapReply, ...change } } };
    assert.equal(mapLine(malformed, session), undefined);
  }
  for (const history of [[], [{ role: 'user', text }], [answer], [line, line]])
    await assert.rejects(replyToMapQuestion(session, history, args), /unknown|ambiguous/i);
  for (const answer of ['', ' ', 8, 'a'.repeat(4001)])
    await assert.rejects(replyToMapQuestion(session, [line], { ...args, answer }));
  await assert.rejects(replyToMapQuestion(other, [line], args));
  for (const change of [{ panel: 'start' }, { anchor: 'missing' }, { revision: '0'.repeat(40) }]) {
    const stale = { ...line, mapQuestion: { ...line.mapQuestion, ...change } };
    await assert.rejects(replyToMapQuestion(session, [stale], args));
  }
});
test('a map cannot execute source markup, overwrite Markdown, or retarget a question after revision', async (t) => {
  process.env.COMPANION_HOME = await mkdtemp(join(tmpdir(), 'companion-map-'));
  t.after(() => rm(process.env.COMPANION_HOME, { recursive: true, force: true }));
  const id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const page = await save(id, 'new', '# Notes', 'separate');
  const attack = html
    .replace('<svg ', '<svg onload="TEST_INJECTION" ')
    .replace(
      '<defs>',
      '<script>TEST_INJECTION</script><foreignObject>TEST_INJECTION</foreignObject><defs>',
    );
  const v1 = await publish(id, 'new', attack, 'First');
  const doc = await loadMap(id);
  assert.equal(doc.panels.length, 2);
  assert.equal(doc.panels.flatMap((x) => x.items).length, 6);
  assert(!JSON.stringify(doc).includes('TEST_INJECTION'));
  assert.equal((await read(id)).revision, page);
  await assert.rejects(loadMap(id, page));
  const v2 = await publish(id, v1, html.replaceAll('Reader', 'newName'), 'Changed');
  const ask = { panel: 'preview', anchor: 'document--reader', kind: 'question', text: 'Why?' };
  const original = await point(id, v1, ask);
  assert.match(original, /Document → Reader/);
  assert(original.includes(v1));
  assert.match(original, /Why\?/);
  assert.match(await point(id, v2, ask), /newName/);
  await assert.rejects(point(id, v1, { ...ask, kind: 'decision' }), { status: 409 });
  await assert.rejects(point(id, v2, { ...ask, panel: 'start' }), { status: 404 });
  await assert.rejects(point(id, v2, { ...ask, text: ' ' }), { status: 400 });
  await assert.rejects(publish(id, v1, html, 'Stale edit'));
});
