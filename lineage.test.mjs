import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { read, save, inherit } from './artifact.mjs';
import { artifactTool } from './page-tools.mjs';
import { point, replyToMapQuestion, linkMapExchange, restoreMapHistory } from './shape.mjs';
import { mapLine } from './map-chat.mjs';
import { lineage } from './lineage.mjs';

function receipt(toolName, base) {
  return {
    type: 'message',
    message: {
      role: 'toolResult',
      toolName,
      isError: false,
      content: [{ type: 'text', text: JSON.stringify({ base, changed: true }) }],
    },
  };
}
function fixture(t) {
  const root = mkdtempSync('/tmp/pc-lineage-');
  process.env.COMPANION_HOME = root + '/pages';
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function session(parent) {
    const id = randomUUID();
    const file = root + '/date_' + id + '.jsonl';
    const header = { type: 'session', id, cwd: root, parentSession: parent?.file };
    writeFileSync(file, JSON.stringify(header) + '\n');
    return { file, id, header };
  }
  const parent = session(),
    child = session(parent);
  return { root, parent, child, session };
}
test('fork inherits only the recorded Page and selectable map, with independent exact history', async (t) => {
  const { root, parent, child } = fixture(t);
  const first = await save(parent.id, 'new', 'Earlier', 'Earlier');
  const base = await save(parent.id, first, 'At fork', 'Snapshot');
  const map = await artifactTool(parent.id, 'update_shape_map', {
    base: 'new',
    title: 'Combat',
    summary: 'New',
    nodes: [{ id: 'swing', name: 'Swing' }],
    links: [],
  });
  const newer = await save(parent.id, base, 'After fork', 'Private later work');
  const branch = [
    receipt('update_page', first),
    receipt('update_page', base),
    receipt('update_shape_map', map.base),
    {
      ...receipt('update_page', newer),
      message: { ...receipt('update_page', newer).message, isError: true },
    },
  ];
  const source = await lineage(child.header, root, branch);
  await inherit(child.id, source);
  assert.equal((await read(child.id)).current, base);
  assert.equal((await read(child.id, first)).text, 'Earlier');
  await assert.rejects(read(child.id, newer));
  assert.match(
    await point(child.id, map.base, {
      kind: 'question',
      anchor: 'swing',
      panel: 'overview',
      text: 'Where?',
    }),
    /Swing/,
  );
  const changed = await save(child.id, base, 'Child work', 'Independent');
  await inherit(child.id, source);
  assert.equal((await read(child.id)).current, changed);
  assert.equal((await read(parent.id)).current, newer);
  rmSync(root + '/pages/' + parent.id + '.git', { recursive: true });
  assert.equal((await read(child.id, first)).text, 'Earlier');
});
test('a fork can replay but never target an ancestor’s exact map exchange on its copied branch', async (t) => {
  const { root, parent, child, session } = fixture(t);
  const grand = session(child),
    unrelated = session();
  const drawing = { summary: 'First', nodes: [{ id: 'a', name: 'A' }], links: [] };
  const update = async (base, title) =>
    (await artifactTool(parent.id, 'update_shape_map', { ...drawing, base, title })).base;
  const v1 = await update('new', 'Before');
  const target = { panel: 'overview', anchor: 'a' };
  const question = {
    type: 'custom_message', customType: 'companion-map-question', details: { session: parent.id },
    content: await point(parent.id, v1, { ...target, kind: 'question', text: 'Why?' }),
  };
  const line = mapLine(question, parent.id);
  const args = { questionId: line.mapQuestion.questionId, answer: 'Because.' };
  const mapReply = await replyToMapQuestion(parent.id, [line], args);
  const reply = {
    role: 'toolResult', toolName: 'reply_to_map_question', isError: false, details: { mapReply },
  };
  const revision = await update(v1, 'At fork');
  const linkArgs = { ...target, revision, questionId: args.questionId, replyId: mapReply.replyId };
  const mapLink = await linkMapExchange(parent.id, [line, mapLine(reply, parent.id)], linkArgs);
  const link = { role: 'toolResult', toolName: 'link_map_exchange', isError: false, details: { mapLink } };
  const later = await update(revision, 'Private changes after fork');
  const branch = [
    receipt('update_shape_map', v1), question, { type: 'message', message: reply },
    receipt('update_shape_map', revision), { type: 'message', message: link },
  ];
  const source = await lineage(grand.header, root, branch);
  await inherit(grand.id, source);
  const replay = (message, proof = source) => mapLine(message, grand.id, proof);
  const history = branch.map((entry) => replay(entry.message || entry)).filter(Boolean);
  assert.equal(history.length, 3, 'Copy only the question, successful reply and link on this branch');
  assert.equal(mapLine(reply, grand.id), undefined, 'The live/tool path stays session-only');
  assert.equal(replay({ ...reply, isError: true }), undefined);
  assert.deepEqual(replay({ ...question, details: { session: unrelated.id } }), {
    role: 'user', text: question.content,
  });
  assert.equal(replay({ ...reply, details: { mapReply: { ...mapReply, session: unrelated.id } } }), undefined);
  const pageOnly = await lineage(grand.header, root, [receipt('read_page', revision)]);
  assert.equal(replay(reply, pageOnly), undefined);
  assert.equal(replay({ role: 'user', content: question.content }), undefined);
  const restore = (lines) => restoreMapHistory(grand.id, lines, source);
  const restored = await restore(history);
  assert.deepEqual(restored.map((item) => item.text), [
    'Why?', 'Because.', `Context only · A · ${v1.slice(0, 7)}`,
  ]);
  assert.deepEqual(restored[2].mapLink.source, restored[1].mapReply);
  assert.equal(restored[0].mapQuestion.questionId, args.questionId);
  assert(!JSON.stringify(restored).includes(parent.id), 'Keep ancestor session IDs out of browser snapshots');
  await assert.rejects(replyToMapQuestion(grand.id, restored, args), /unknown|ambiguous/i);
  await assert.rejects(linkMapExchange(grand.id, restored, linkArgs), /unknown|ambiguous/i);
  const [q, r, l] = history;
  const changedLink = (change) => replay({ ...link, details: { mapLink: { ...mapLink, ...change } } });
  for (const partial of [
    [q, l], [r, l], [q, q, r, l], [q, r, r, l],
    [q, r, changedLink({ revision: later })], [q, r, changedLink({ name: 'Wrong point' })],
    [q, r, changedLink({ session: child.id })],
    [q, r, changedLink({ source: { ...mapLink.source, anchor: 'other' } })],
  ]) assert(!(await restore(partial)).some((item) => item.mapLink));
  rmSync(root + '/pages/' + grand.id + '.git', { recursive: true });
  assert.deepEqual(await restore(history), [{ role: 'user', text: question.content }]);
});
test('unrelated or unproven artifacts stay private; a missing intermediate store and partially written child are safe', async (t) => {
  const { root, parent, child, session } = fixture(t);
  const grand = session(child);
  const page = await save(parent.id, 'new', 'Original', 'Original');
  const map = await save(parent.id, 'new', '{}', 'Map', true);
  const own = await save(grand.id, 'new', 'Local', 'Independent');
  const branch = [receipt('update_page', page), receipt('update_shape_map', map)];
  await inherit(grand.id, await lineage(grand.header, root, branch));
  assert.equal((await read(grand.id)).current, own);
  assert.equal((await read(grand.id, '', true)).current, map);
  const unrelated = session();
  await inherit(unrelated.id, await lineage(unrelated.header, root, branch));
  assert.equal((await read(unrelated.id)).current, '');
  await inherit(child.id, await lineage(child.header, root, [receipt('update_shape_map', page)]));
  assert.equal((await read(child.id, '', true)).current, '');
  assert.equal((await read(child.id)).current, '');
  writeFileSync(parent.file, JSON.stringify({ ...parent.header, id: randomUUID() }) + '\n');
  await inherit(child.id, await lineage(child.header, root, branch));
  assert.equal((await read(child.id)).current, '');
});

test('section tool current receipts pin Page on forks, but historical reads do not', async (t) => {
  const { root, parent, child } = fixture(t);
  const base = await save(parent.id, 'new', '# Current\noriginal\n', 'First');
  for (const name of ['list_sections', 'get_section', 'update_section']) {
    const source = await lineage(child.header, root, [receipt(name, name === 'list_sections' ? base : `${base}:0:${'a'.repeat(32)}`)]);
    assert.equal(source.pins.page, base, name);
  }
  const historical = { type: 'message', message: { role: 'toolResult', toolName: 'get_section', isError: false, content: [{ type: 'text', text: JSON.stringify({ revision: base, isCurrent: true }) }] } };
  assert.equal(await lineage(child.header, root, [historical]), undefined);
});

test('foreign section receipts never change the local fork Page pin', async t => {
  const {root,parent,child}=fixture(t);
  const local=await save(parent.id,'new','# Local\ncontent','Local');
  const branch=[receipt('update_page',local), {type:'message',message:{role:'toolResult',toolName:'get_section',isError:false,content:[{type:'text',text:JSON.stringify({source:randomUUID(),revision:'f'.repeat(40),index:0,name:'External',level:1,markdown:'foreign'})}]}}];
  const source=await lineage(child.header,root,branch);
  assert.equal(source.pins.page,local);
  await inherit(child.id,source);
  assert.equal((await read(child.id)).text,'# Local\ncontent');
});
