import { randomBytes, randomInt } from 'node:crypto';

// IDs are display handles, not credentials. Tokens never appear on the board or in Pi.
function label(ua = '') {
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'Browser';
  const os = /Android/.test(ua)
    ? 'Android'
    : /iPhone|iPad/.test(ua)
      ? 'iOS'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Macintosh/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : '';
  return os ? `${browser} on ${os}` : browser;
}

export class Devices {
  #clients = new Map();
  #next = 1;
  #invitation;
  get size() {
    return this.#clients.size;
  }
  invite(show, onExpiry) {
    this.#cancel();
    const pin = String(randomInt(1e9, 1e10));
    const lifetime = 5 * 60_000;
    const expires = Date.now() + lifetime;
    const cleanup = show(pin);
    const timer = setTimeout(() => {
      this.#cancel();
      onExpiry();
    }, lifetime);
    this.#invitation = { pin, expires, cleanup, timer, attempts: 5 };
    return pin;
  }
  #cancel() {
    const pending = this.#invitation;
    if (!pending) return;
    this.#invitation = undefined;
    clearTimeout(pending.timer);
    pending.cleanup?.();
  }
  accept(code, ua) {
    const pending = this.#invitation;
    if (!pending || Date.now() >= pending.expires || pending.attempts <= 0) return;
    if (code !== pending.pin) {
      if (--pending.attempts === 0) {
        pending.cleanup?.();
        pending.cleanup = undefined;
      }
      return;
    }
    this.#cancel();
    return this.issue(ua);
  }
  issue(ua, passkey) {
    const token = randomBytes(32).toString('base64url');
    const client = { id: String(this.#next++), label: label(ua) };
    if (passkey) client.passkey = passkey;
    this.#clients.set('Bearer ' + token, client);
    return { token, client };
  }
  authorize(header) {
    return this.#clients.get(header);
  }
  list() {
    return [...this.#clients.values()];
  }
  revoke(id) {
    for (const [key, client] of this.#clients) {
      if (client.id !== id) continue;
      this.#clients.delete(key);
      return true;
    }
    return false;
  }
  close() {
    this.#cancel();
    this.#clients.clear();
  }
}
