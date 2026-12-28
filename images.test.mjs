import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, symlinkSync, truncateSync } from 'node:fs';
import sharp from 'sharp';
import { shareImage, readImage, preparePhoto, storeImage } from './images.mjs';

test('phone uploads are bounded, oriented, stripped and stored for one session only', async (t) => {
  setup(t);
  const original = await sharp({
    create: { width: 2048, height: 1024, channels: 3, background: 'blue' },
  })
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();
  const normalized = await preparePhoto(original);
  const meta = await sharp(normalized).metadata();
  assert.equal(meta.height, 1568);
  assert.equal(meta.width, 784);
  assert.equal(meta.format, 'webp');
  assert(!meta.exif);
  const id = await storeImage(a, normalized);
  assert.deepEqual(await readImage(a, id), normalized);
  await assert.rejects(readImage(b, id));
  for (const data of [Buffer.alloc(0), Buffer.from('<svg/>'), Buffer.alloc(12 * 1024 * 1024 + 1)])
    await assert.rejects(preparePhoto(data));
});
const a = 'a'.repeat(36),
  b = 'b'.repeat(36);
function setup(t) {
  const dir = mkdtempSync('/tmp/pc-images-');
  process.env.COMPANION_HOME = dir + '/data';
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir + '/shot.png';
}
test('private attachment persists without source, strips metadata, no path or cross-session reads', async (t) => {
  const path = setup(t);
  await sharp({ create: { width: 31, height: 21, channels: 3, background: 'red' } })
    .withMetadata()
    .png()
    .toFile(path);
  const item = await shareImage(a, { path, caption: 'Town square' });
  rmSync(path);
  assert.equal(item.caption, 'Town square');
  assert(!JSON.stringify(item).includes(path));
  const meta = await sharp(await readImage(a, item.id)).metadata();
  assert.equal(meta.width, 31);
  assert(!meta.exif);
  await assert.rejects(readImage(b, item.id));
  await assert.rejects(readImage(a, '../shot.png'));
});
test('file sharing refuses non-images, symlinks, large files and paths outside explicit absolute paths', async (t) => {
  const path = setup(t);
  writeFileSync(path, '<svg><script>bad()</script></svg>');
  symlinkSync(path, path + '.png');
  for (const file of [path, path + '.png', 'relative.png', 'https://example.com/a.png', '/dev/null'])
    await assert.rejects(shareImage(a, { path: file, caption: 'Rejected' }));
  truncateSync(path, 13 * 1024 * 1024);
  await assert.rejects(shareImage(a, { path, caption: 'Too big' }), /12 MiB/);
});
