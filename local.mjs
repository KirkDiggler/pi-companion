import { connect } from 'node:net';
import { spawn } from 'node:child_process';
import { mkdirSync, lstatSync, readFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

export const version = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8'),
).version;
export function dashboardPort(value = process.env.PI_COMPANION_PORT ?? '8443') {
  if (!/^\d{4,5}$/.test(value) || Number(value) < 1024 || Number(value) > 65535)
    throw Error('PI_COMPANION_PORT must be 1024–65535.');
  return Number(value);
}

// Only local processes running as this user can register a terminal.
export function socketPath() {
  const dir = join(process.env.XDG_RUNTIME_DIR || join(homedir(), '.pi'), 'pi-companion');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(dir);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || stat.mode & 0o077)
    throw Error('Unsafe Companion socket directory');
  const path = join(dir, 'hub.sock');
  if (Buffer.byteLength(path) > (process.platform === 'darwin' ? 103 : 107))
    throw Error('Companion socket path too long. Set XDG_RUNTIME_DIR to a shorter private directory.');
  return path;
}
export function listenLines(socket, receive) {
  let buffer = '';
  socket.setEncoding('utf8');
  socket.on('data', (data) => {
    buffer += data;
    let end;
    try {
      while ((end = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        receive(JSON.parse(line));
      }
      if (buffer.length > 64 * 1024 * 1024) socket.destroy();
    } catch {
      socket.destroy();
    }
  });
}
export function write(socket, data) {
  if (socket.destroyed || socket.writableEnded) return;
  if (socket.writableLength > 64 * 1024 * 1024) {
    socket.destroy();
    return;
  }
  socket.write(JSON.stringify(data) + '\n');
}
function launch(path, host) {
  // Don't pass Pi's model credentials, session ID, or project working directory to the hub.
  const env = {};
  for (const key of [
    'HOME',
    'USER',
    'PATH',
    'DISPLAY',
    'XAUTHORITY',
    'WAYLAND_DISPLAY',
    'XDG_RUNTIME_DIR',
    'XDG_CURRENT_DESKTOP',
    'DBUS_SESSION_BUS_ADDRESS',
    'COMPANION_HOME',
    'PI_COMPANION_PORT',
  ]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const hub = fileURLToPath(new URL('./hub.mjs', import.meta.url));
  // macOS acquires the lock inside the detached process before it touches any socket.
  const [file, ...args] =
    process.platform === 'darwin'
      ? [process.execPath, hub, host]
      : ['flock', '-n', '-F', path + '.lock', process.execPath, hub, host];
  const proc = spawn(file, args, {
    detached: true,
    stdio: 'ignore',
    cwd: homedir(),
    env,
  });
  proc.on('error', () => {});
  proc.unref();
}
export async function joinHub(host, existingOnly = false) {
  const path = socketPath();
  dashboardPort();
  for (let i = 0; i < 60; i++) {
    try {
      return await new Promise((resolve, reject) => {
        const socket = connect(path, () => resolve(socket));
        socket.on('error', reject);
      });
    } catch (e) {
      if (!['ECONNREFUSED', 'ENOENT'].includes(e.code)) throw e;
      if (existingOnly)
        throw Error(
          'No Companion dashboard running. Start one terminal with /remote connect <private IPv4>.',
        );
      if (existsSync(join(homedir(), '.local/share/pi-companion/travel.enabled')))
        throw Error(
          'Travel service not ready. Check systemctl --user status pi-companion-travel.service.',
        );
      if (i === 0 || i === 25) launch(path, host || '127.0.0.1');
      await sleep(85);
    }
  }
  throw Error('Could not start Companion. Check Node, installed dependencies and the hub lock.');
}
