import { readConfig } from './public-config.mjs';
import { homedir } from 'node:os';
import { join } from 'node:path';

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
