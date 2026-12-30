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

test('updating a section without a Page directs creation through the whole-Page tools', async (t) => {
  setup(t);
  await assert.rejects(
    artifactTool(a, 'update_section', { name: 'Current', base: 'new', markdown: 'body', summary: 'edit' }),
    (error) => /read_page/.test(error.message) && /update_page/.test(error.message) && !/get_section/.test(error.message),
  );
  assert.equal((await artifactTool(a, 'read_page')).base, 'new');
});

test('section tools isolate bodies, preserve bytes, and guard against stale or ambiguous writes', async (t) => {
  setup(t);
  const markdown = 'Intro secret\r\n\r\n# Current\r\nold\r\n\r\n## Detail\r\ninside\r\n# Evidence\r\nprivate\r\n```md\r\n# Not a heading\r\n```\r\n# Current\r\nother\r\n';
  const first = await artifactTool(a, 'update_page', { base: 'new', markdown, summary: 'initial' });
  const list = await artifactTool(a, 'list_sections');
  assert.deepEqual(list.sections, [
    { index: 0, name: 'Current', level: 1 }, { index: 1, name: 'Detail', level: 2 },
    { index: 2, name: 'Evidence', level: 1 }, { index: 3, name: 'Current', level: 1 },
  ]);
  assert(!JSON.stringify(list).includes('private'));
  await assert.rejects(artifactTool(a, 'get_section', { name: 'Current' }), /ambiguous/i);
  await assert.rejects(artifactTool(a, 'get_section', { name: 'missing' }), /not found/i);
  await assert.rejects(artifactTool(a, 'get_section', { name: 'Evidence', index: 2 }), /selector/i);
  const section = await artifactTool(a, 'get_section', { index: 0 });
  assert.match(section.base, new RegExp(`^${first.base}:0:[a-f0-9]{32}$`));
  assert.deepEqual({ ...section, base: undefined }, { base: undefined, index: 0, name: 'Current', level: 1, markdown: 'old\r\n\r\n## Detail\r\ninside\r\n' });
  const updated = await artifactTool(a, 'update_section', { index: 0, base: section.base, markdown: 'new\r\n', summary: 'current' });
  assert.equal((await artifactTool(a, 'read_page')).markdown, 'Intro secret\r\n\r\n# Current\r\nnew\r\n# Evidence\r\nprivate\r\n```md\r\n# Not a heading\r\n```\r\n# Current\r\nother\r\n');
  await assert.rejects(artifactTool(a, 'update_section', { index: 2, base: section.base, markdown: 'oops\n', summary: 'stale' }), /get_section/);
  const old = await artifactTool(a, 'get_section', { name: 'Evidence', revision: first.base });
  assert.equal(old.isCurrent, false);
  assert.equal(old.revision, first.base);
  assert(!Object.hasOwn(old, 'base'));
  assert(!JSON.stringify(old).includes('Intro secret'));
  await assert.rejects(artifactTool(b, 'get_section', { index: 0, revision: first.base }), /Unknown revision/);
  await assert.rejects(artifactTool(b, 'update_section', { index: 0, base: updated.base, markdown: 'bad', summary: 'bad' }), /read_page.*update_page/);
  const evidence = await artifactTool(a, 'get_section', { name: 'Evidence' });
  assert.equal(evidence.index, 1); // offsets shifted after removing the nested heading
  const unchanged = await artifactTool(a, 'update_section', { index: evidence.index, base: evidence.base, markdown: evidence.markdown, summary: 'same' });
  assert.equal(unchanged.changed, false);
  await assert.rejects(artifactTool(a, 'update_section', { index: 0, base: updated.base, markdown: '```\n', summary: 'bad fence' }), /boundary/i);
  await assert.rejects(artifactTool(a, 'update_section', { index: 0, base: updated.base, markdown: '# sibling\n', summary: 'bad heading' }), /boundary/i);
  assert(updated.base.startsWith((await artifactTool(a, 'read_page')).base + ':0:'));
});

test('an edit base is bound to the section read, not merely the Page revision', async (t) => {
  setup(t);
  await artifactTool(a, 'update_page', { base: 'new', markdown: '# First\none\n# Second\ntwo\n', summary: 'initial' });
  const first = await artifactTool(a, 'get_section', { name: 'First' });
  await assert.rejects(artifactTool(a, 'update_section', { name: 'Second', base: first.base, markdown: 'wrong\n', summary: 'wrong target' }), /get_section/i);
  assert.equal((await artifactTool(a, 'get_section', { name: 'Second' })).markdown, 'two\n');
});

test('a section base cannot be reused in another session even with the same revision', async (t) => {
  setup(t);
  const first = await artifactTool(a, 'update_page', { base: 'new', markdown: '# Current\nold\n', summary: 'first' });
  const { inherit } = await import('./artifact.mjs');
  await inherit(b, { pins: { page: first.base }, ancestors: [a] });
  const section = await artifactTool(a, 'get_section', { name: 'Current' });
  await assert.rejects(artifactTool(b, 'update_section', { name: 'Current', base: section.base, markdown: 'wrong\n', summary: 'wrong session' }), /get_section/i);
  assert.equal((await artifactTool(b, 'get_section', { name: 'Current' })).markdown, 'old\n');
});

test('setext headings, fenced blocks and racing writers keep section boundaries', async (t) => {
  setup(t);
  await artifactTool(a, 'update_page', {
    base: 'new', markdown: 'Title\n=====\nintro\n```\n# Hidden\n```\nNext\n----\nlast\n', summary: 'first',
  });
  const list = await artifactTool(a, 'list_sections');
  assert.deepEqual(list.sections.map(({ name }) => name), ['Title', 'Next']);
  const section = await artifactTool(a, 'get_section', { name: 'Next' });
  const results = await Promise.allSettled(['A\n', 'B\n'].map((markdown) =>
    artifactTool(a, 'update_section', { name: 'Next', base: section.base, markdown, summary: 'race' })));
  assert.equal(results.filter(({ status }) => status === 'fulfilled').length, 1);
  assert.match(results.find(({ status }) => status === 'rejected').reason.message, /get_section/);
  assert.match((await artifactTool(a, 'read_page')).markdown, /^Title\n=====\nintro\n```\n# Hidden\n```\nNext\n----\n[AB]\n$/);
});

test('a final heading with no line ending can acquire a body without changing its bytes', async (t) => {
  setup(t);
  await artifactTool(a, 'update_page', { base: 'new', markdown: '# End', summary: 'first' });
  const section = await artifactTool(a, 'get_section', { name: 'End' });
  await artifactTool(a, 'update_section', { name: 'End', base: section.base, markdown: 'Testing.', summary: 'body' });
  assert.equal((await artifactTool(a, 'read_page')).markdown, '# End\nTesting.');
});


test('section replacement supplies only missing boundary separators in the existing style', async (t) => {
  setup(t);
  for (const [session, newline] of [[a, '\n'], [b, '\r\n'], ['c'.repeat(36), '\r']]) {
    const original = `# Current${newline}Old${newline}# Evidence${newline}private${newline}`;
    await artifactTool(session, 'update_page', { base: 'new', markdown: original, summary: 'first' });
    let section = await artifactTool(session, 'get_section', { name: 'Current' });
    await artifactTool(session, 'update_section', { name: 'Current', base: section.base, markdown: 'Testing.', summary: 'body' });
    assert.equal((await artifactTool(session, 'read_page')).markdown, `# Current${newline}Testing.${newline}# Evidence${newline}private${newline}`);
    section = await artifactTool(session, 'get_section', { name: 'Current' });
    const same = await artifactTool(session, 'update_section', { name: 'Current', base: section.base, markdown: `Testing.${newline}`, summary: 'same' });
    assert.equal(same.changed, false);
    for (const markdown of ['# Sibling', '```\nopen'])
      await assert.rejects(artifactTool(session, 'update_section', { name: 'Current', base: section.base, markdown, summary: 'bad' }), /boundary/i);
  }
});

test('an unterminated final heading adopts the existing newline style', async (t) => {
  setup(t);
  await artifactTool(a, 'update_page', { base: 'new', markdown: '# First\r\nbody\r\n# End', summary: 'first' });
  const section = await artifactTool(a, 'get_section', { name: 'End' });
  await artifactTool(a, 'update_section', { name: 'End', base: section.base, markdown: 'Testing.', summary: 'body' });
  assert.equal((await artifactTool(a, 'read_page')).markdown, '# First\r\nbody\r\n# End\r\nTesting.');
});
