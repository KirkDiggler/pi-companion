import { readFile } from 'node:fs/promises';
import { loadMap, publish } from './shape.mjs';
const session = process.env.PI_SESSION_ID;
if (!session) throw Error('Run in the originating Pi session');
const [file, base, summary] = process.argv.slice(2);
if (!file) {
  const doc = await loadMap(session);
  console.log(doc.current || 'new', doc.title);
} else console.log(await publish(session, base, await readFile(file, 'utf8'), summary));
