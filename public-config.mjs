import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const MAX_BYTES = 64 * 1024;
// JSON.parse accepts repeated member names. Detect them independently so an
// ambiguous configuration cannot be interpreted differently by another tool.
function hasDuplicateKeys(text) {
  const tokens = /"(?:\\.|[^"\\])*"|[{}\[\]:,]/g;
  const stack = [];
  for (const match of text.matchAll(tokens)) {
    const token = match[0];
    if (token === '{') stack.push(new Set());
    else if (token === '[') stack.push(null);
    else if (token === '}' || token === ']') stack.pop();
    else if (token.startsWith('"') && /^\s*:/.test(text.slice(match.index + token.length))) {
      const keys = stack.at(-1);
      const key = JSON.parse(token);
      if (keys.has(key)) return true;
      keys.add(key);
    }
  }
  return false;
}

export function readConfig(file) {
  let fd;
  try {
    // Non-blocking open avoids hanging on a FIFO; only regular files are read.
    fd = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK);
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_BYTES) return undefined;
    const bytes = Buffer.alloc(MAX_BYTES + 1);
    let length = 0;
    while (length < bytes.length) {
      const count = readSync(fd, bytes, length, bytes.length - length, null);
      if (!count) break;
      length += count;
    }
    if (length > MAX_BYTES) return undefined;
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length));
    const config = JSON.parse(text);
    if (hasDuplicateKeys(text)) return undefined;
    return config;
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function approvedDisplays(file = join(homedir(), '.config', 'pi-companion', 'displays.json')) {
  return readConfig(file) ?? {};
}
