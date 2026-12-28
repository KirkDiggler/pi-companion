// Local writer for the current Pi session. No browser write endpoint.
import { readFile } from 'node:fs/promises';
import { read, save } from './artifact.mjs';
const [file, base, summary] = process.argv.slice(2);
const id = process.env.PI_SESSION_ID;
if (!id) throw Error('Run inside a Pi session');
if (!file) {
  const { current, text } = await read(id);
  console.log(current || 'new');
  process.stdout.write(text);
} else {
  console.log(await save(id, base, await readFile(file, 'utf8'), summary));
}
