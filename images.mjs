// Paths come only from the local Pi tool. Browsers can request only published attachment IDs.
import { constants } from 'node:fs';
import { open, mkdir, lstat, writeFile, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';

const limit = 12 * 1024 * 1024;
function folder(session) {
  if (!/^[a-f0-9-]{16,64}$/i.test(session)) throw Error('Invalid session');
  return join(process.env.COMPANION_HOME || join(homedir(), '.pi', 'companion'), `${session}.images`);
}
async function bytes(path) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.uid !== process.getuid() || !info.size || info.size > limit)
      throw Error('Expected your own regular image file up to 12 MiB');
    const buf = Buffer.alloc(info.size);
    let offset = 0;
    while (offset < buf.length) {
      const { bytesRead } = await file.read(buf, offset, buf.length - offset, offset);
      if (!bytesRead) throw Error('Image changed');
      offset += bytesRead;
    }
    return buf;
  } finally {
    await file.close();
  }
}
export async function shareImage(session, { path, caption }) {
  if (
    typeof path !== 'string' ||
    !isAbsolute(path) ||
    !/\.(png|jpe?g|webp)$/i.test(path) ||
    typeof caption !== 'string' ||
    !caption.trim() ||
    caption.length > 180 ||
    /[\r\n\0]/.test(caption)
  )
    throw Error('Provide an absolute PNG, JPEG or WebP path and short caption');
  const image = await raster(await bytes(path));
  const output = await image.autoOrient().webp({ lossless: true, effort: 2 }).toBuffer();
  return { id: await storeImage(session, output), caption: caption.trim() };
}
async function raster(input) {
  if (!input.length || input.length > limit) throw Error('Invalid image size');
  if (
    !(
      input.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ||
      input.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')) ||
      (input.toString('latin1', 0, 4) === 'RIFF' && input.toString('latin1', 8, 12) === 'WEBP')
    )
  )
    throw Error('Unsupported image');
  // Decode one bounded raster, apply orientation, and discard EXIF, embedded files and active content.
  const image = sharp(input, { limitInputPixels: 24_000_000, failOn: 'error' });
  const meta = await image.metadata();
  if (!['png', 'jpeg', 'webp'].includes(meta.format) || meta.pages > 1) throw Error('Use a still image');
  return image;
}
export async function preparePhoto(input) {
  const image = await raster(input);
  return image
    .autoOrient()
    .resize({ width: 1568, height: 1568, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 90, effort: 2 })
    .toBuffer();
}
export async function storeImage(session, output) {
  const dir = folder(session);
  if (output.length > limit) throw Error('Published image exceeds 12 MiB');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const stat = await lstat(dir);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || stat.mode & 0o077)
    throw Error('Unsafe image storage');
  const id = randomUUID();
  await writeFile(join(dir, id + '.webp'), output, { flag: 'wx', mode: 0o600 });
  return id;
}
export function discardImage(session, id) {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw Error('Invalid image');
  return rm(join(folder(session), id + '.webp'), { force: true });
}
export function readImage(session, id) {
  if (!/^[0-9a-f-]{36}$/.test(id)) return Promise.reject(Error('Invalid image'));
  return bytes(join(folder(session), id + '.webp'));
}
