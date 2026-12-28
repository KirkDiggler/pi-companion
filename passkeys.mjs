import {
  generateRegistrationOptions,
  generateAuthenticationOptions,
  verifyRegistrationResponse,
  verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import { randomBytes } from 'node:crypto';
import { mkdirSync, lstatSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const nonce = () => randomBytes(32).toString('base64url');
const encoded = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]+$/.test(value);
function check(path, directory = false) {
  const stat = lstatSync(path);
  if (
    stat.uid !== process.getuid() ||
    stat.mode & 0o077 ||
    !(directory ? stat.isDirectory() : stat.isFile())
  )
    throw Error('Expected private Companion credential storage');
}
// Single writer under hub.sock.lock. Only public credentials survive a restart.
export class Passkeys {
  #file;
  #data;
  #pending = new Map();
  #grants = new WeakMap();
  #origin;
  constructor(dir, dns, owner, origin = 'https://' + dns) {
    this.#origin = origin;
    mkdirSync(dir, { mode: 0o700, recursive: true });
    check(dir, true);
    this.#file = join(dir, 'passkeys.json');
    try {
      check(this.#file);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      this.#save({ dns, owner, user: nonce(), next: 1, keys: [] });
      return;
    }
    const data = JSON.parse(readFileSync(this.#file, 'utf8'));
    if (
      data.dns !== dns ||
      data.owner !== owner ||
      !encoded(data.user) ||
      data.user.length !== 43 ||
      !Number.isSafeInteger(data.next) ||
      data.next < 1 ||
      !Array.isArray(data.keys) ||
      data.keys.some(
        (k) =>
          !encoded(k.id) ||
          !/^[A-Za-z ]{1,64}$/.test(k.label ?? '') ||
          !encoded(k.publicKey) ||
          !Number.isSafeInteger(k.counter) ||
          k.counter < 0 ||
          !Number.isSafeInteger(k.handle) ||
          k.handle < 1 ||
          k.handle >= data.next ||
          !Number.isFinite(k.used),
      ) ||
      new Set(data.keys.map((k) => k.handle)).size !== data.keys.length ||
      new Set(data.keys.map((k) => k.id)).size !== data.keys.length
    )
      throw Error('Passkey store invalid or owned by a different Tailscale account or host');
    this.#data = data;
  }
  #save(data) {
    const tmp = this.#file + '.' + nonce();
    try {
      writeFileSync(tmp, JSON.stringify(data), { mode: 0o600, flag: 'wx', flush: true });
      renameSync(tmp, this.#file);
      this.#data = data;
    } finally {
      rmSync(tmp, { force: true });
    }
  }
  list() {
    return this.#data.keys.map(({ handle, used, label }) => ({ handle, used, label }));
  }
  forget(handle) {
    const keys = this.#data.keys.filter((k) => k.handle !== handle);
    if (keys.length === this.#data.keys.length) return false;
    this.#save({ ...this.#data, keys });
    return true;
  }
  grant(client) {
    if (!client || client.passkey) throw Error('Choose a PIN-paired browser.');
    this.#grants.set(client, Date.now() + 300000);
  }
  granted(client) {
    return !!client && !client.passkey && this.#grants.get(client) > Date.now();
  }
  async begin(kind, client) {
    for (const [id, p] of this.#pending) if (p.until <= Date.now()) this.#pending.delete(id);
    if (this.#pending.size >= 32) throw Error('Too many attempts');
    const { dns, user, keys } = this.#data;
    const common = { rpID: dns, timeout: 90000 };
    let options;
    if (kind === 'register') {
      if (!this.granted(client)) throw Error('No enrollment grant');
      options = await generateRegistrationOptions({
        ...common,
        rpName: 'Pi Companion',
        userID: Buffer.from(user, 'base64url'),
        userName: 'Pi Companion',
        attestationType: 'none',
        excludeCredentials: keys.map(({ id }) => ({ id })),
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      });
    } else if (kind === 'unlock')
      options = await generateAuthenticationOptions({ ...common, userVerification: 'required' });
    else throw Error('Unknown operation');
    if (this.#pending.size >= 32) throw Error('Too many attempts');
    const ticket = nonce();
    this.#pending.set(ticket, {
      kind,
      client,
      challenge: options.challenge,
      until: Date.now() + 120000,
    });
    return { ticket, options };
  }
  async finish(kind, client, ticket, response, active) {
    const p = this.#pending.get(ticket);
    this.#pending.delete(ticket);
    const valid = () =>
      p && p.kind === kind && p.client === client && Date.now() < p.until && active();
    if (!valid()) throw Error('Challenge expired');
    const { dns } = this.#data;
    const common = {
      response,
      expectedChallenge: p.challenge,
      expectedOrigin: this.#origin,
      expectedRPID: dns,
      requireUserVerification: true,
    };
    if (kind === 'register') {
      const result = await verifyRegistrationResponse(common);
      if (!result.verified || !valid() || !this.granted(client))
        throw Error('Registration refused');
      const { credential, credentialDeviceType, credentialBackedUp } = result.registrationInfo;
      const { keys, next } = this.#data;
      if (keys.some((k) => k.id === credential.id)) throw Error('Already registered');
      const record = {
        id: credential.id,
        publicKey: Buffer.from(credential.publicKey).toString('base64url'),
        counter: credential.counter,
        handle: next,
        label: client.label,
        used: Date.now(),
        credentialDeviceType,
        credentialBackedUp,
      };
      this.#save({ ...this.#data, keys: [...keys, record], next: next + 1 });
      this.#grants.delete(client);
      client.passkey = next;
      return next;
    }
    const key = this.#data.keys.find((k) => k.id === response.id);
    if (!key || response.response?.userHandle !== this.#data.user) throw Error('Unknown passkey');
    const result = await verifyAuthenticationResponse({
      ...common,
      credential: {
        id: key.id,
        publicKey: Buffer.from(key.publicKey, 'base64url'),
        counter: key.counter,
      },
    });
    // A concurrent forget or counter update invalidates the in-flight assertion.
    if (!result.verified || !valid() || !this.#data.keys.includes(key))
      throw Error('Unlock refused');
    const { newCounter, credentialBackedUp } = result.authenticationInfo;
    const updated = { ...key, counter: newCounter, credentialBackedUp, used: Date.now() };
    this.#save({ ...this.#data, keys: this.#data.keys.map((k) => (k === key ? updated : k)) });
    return key.handle;
  }
}
