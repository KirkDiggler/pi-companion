import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { read } from './artifact.mjs';
import { loadMap, point, publish } from './shape.mjs';
import { artifactTool } from './page-tools.mjs';
const a = 'a'.repeat(36),
  b = 'b'.repeat(36);
function setup(t) {
  const root = mkdtempSync('/tmp/pi-tools-');
  process.env.COMPANION_HOME = root;
  t.after(() => rmSync(root, { recursive: true, force: true }));
}
test('session-bound page updates require current base and skip unchanged revisions', async (t) => {
  setup(t);
  const page = { session: b, base: 'new', markdown: '# Today', summary: 'First' };
  assert.equal((await artifactTool(a, 'read_page')).base, 'new');
  const first = await artifactTool(a, 'update_page', page);
  assert.match(first.base, /^[a-f0-9]{40}$/);
  assert.equal((await artifactTool(b, 'read_page', { session: a })).markdown, '');
  assert.equal((await artifactTool(a, 'read_page')).markdown, page.markdown);
  await assert.rejects(artifactTool(a, 'update_page', page), /read_page/);
  await assert.rejects(artifactTool(b, 'update_page', { ...page, base: first.base }), /read_page/);
  const same = await artifactTool(a, 'update_page', { ...page, base: first.base });
  assert.equal(same.changed, false);
  assert.equal((await read(a)).revisions.length, 1);
  await artifactTool(a, 'update_page', { ...page, base: first.base, markdown: '# Next' });
  const pin = { revision: first.base };
  assert.deepEqual(await artifactTool(a, 'read_page', pin), {
    revision: first.base, isCurrent: false, markdown: '# Today',
  });
  await assert.rejects(artifactTool(b, 'read_page', pin), /Unknown revision/);
  await assert.rejects(artifactTool(a, 'read_page', { revision: '' }), /Unknown revision/);
  await assert.rejects(artifactTool(a, 'update_page', { ...page, base: first.base }), /read_page/);
  assert.equal((await artifactTool(a, 'read_page')).markdown, '# Next');
  await assert.rejects(artifactTool(a, 'bogus'));
});
const graph = {
  base: 'new',
  summary: 'Trace',
  title: 'Castle',
  nodes: [
    { id: 'guard', name: 'Guard', detail: 'A < B & C' },
    { id: 'game', name: 'Game' },
  ],
  links: [{ from: 'guard', to: 'game', label: 'joins' }],
};
test('maps round trip as structured data and produce selectable, revision-pinned edges', async (t) => {
  setup(t);
  assert.equal((await artifactTool(a, 'read_shape_map')).base, 'new');
  await assert.rejects(
    artifactTool(a, 'update_shape_map', {
      ...graph,
      links: [{ from: 'guard', to: 'unknown', label: 'bad' }],
    }),
  );
  await assert.rejects(
    artifactTool(a, 'update_shape_map', { ...graph, nodes: [graph.nodes[0], graph.nodes[0]] }),
  );
  const first = await artifactTool(a, 'update_shape_map', graph);
  const map = await artifactTool(a, 'read_shape_map');
  assert.deepEqual(map.nodes, graph.nodes);
  assert.deepEqual(map.links, graph.links);
  const doc = await loadMap(a);
  assert.equal(doc.panels[0].items.length, 3);
  assert.match(
    await point(a, first.base, {
      panel: doc.panels[0].id,
      anchor: 'guard--game',
      kind: 'question',
      text: 'Why?',
    }),
    /Guard → Game · joins/,
  );
  await assert.rejects(artifactTool(a, 'update_shape_map', graph), /read_shape_map/);
  assert.equal(
    (await artifactTool(a, 'update_shape_map', { ...map, summary: 'No edits' })).changed,
    false,
  );
  const next = await artifactTool(a, 'update_shape_map', { ...map, title: 'Second', summary: 'Title' });
  assert.notEqual(next.base, first.base);
  assert.equal((await loadMap(a, first.base)).title, 'Castle');
  const manual = await publish(b, 'new', readFileSync('examples/preview.html', 'utf8'), 'Custom');
  assert((await artifactTool(b, 'read_shape_map')).panels.length > 1);
  await assert.rejects(artifactTool(b, 'update_shape_map', { ...graph, base: manual }), /custom/i);
});
