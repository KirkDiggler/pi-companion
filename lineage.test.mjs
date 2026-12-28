import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { read, save, inherit } from './artifact.mjs';
import { artifactTool } from './page-tools.mjs';
import { point } from './shape.mjs';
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
