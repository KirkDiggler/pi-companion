import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { save, read } from './artifact.mjs';
import { publish, loadMap, point } from './shape.mjs';
const html = await readFile(new URL('./examples/preview.html', import.meta.url), 'utf8');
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
