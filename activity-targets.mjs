import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const MAX_BYTES = 64 * 1024;
const LABEL = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,63}$/;
const UNSAFE = /[\\\p{Cc}\p{Cf}\u2028\u2029]/u;

// These are lexical POSIX paths, not realpath checks: a label describes the
// requested path only and makes no claim about symlinks or the file itself.
function canonical(path, absolute) {
  if (typeof path !== 'string' || !path || UNSAFE.test(path)) return false;
  if (path.startsWith('/') !== absolute) return false;
  if (absolute && path === '/') return true;
  const parts = (absolute ? path.slice(1) : path).split('/');
  return parts.every((part) => part && part !== '.' && part !== '..' && !part.startsWith('~'));
}

function exactKeys(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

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

// Only configured labels leave this lookup. No path or tool argument is emitted.
export function loadActivityTargets(file = join(homedir(), '.config', 'pi-companion', 'activity.json')) {
  const config = readConfig(file);
  const targets = new Map();
  if (exactKeys(config, ['targets']) && Array.isArray(config.targets) && config.targets.length <= 64) {
    for (const entry of config.targets) {
      if (!exactKeys(entry, ['path', 'label']) || !canonical(entry.path, true) ||
          typeof entry.label !== 'string' || !LABEL.test(entry.label) || entry.label.endsWith(' ') ||
          targets.has(entry.path)) {
        targets.clear();
        break;
      }
      targets.set(entry.path, entry.label);
    }
  }
  return (cwd, path) => {
    if (canonical(path, true)) return targets.get(path);
    if (!canonical(path, false) || !canonical(cwd, true)) return undefined;
    return targets.get(cwd === '/' ? `/${path}` : `${cwd}/${path}`);
  };
}
