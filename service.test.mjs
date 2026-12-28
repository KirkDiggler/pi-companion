import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync, existsSync, symlinkSync } from 'node:fs';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { joinHub, listenLines, version, write } from './local.mjs';

test(
  'opt-in service starts empty, survives last departure and crash, explicit shutdown cancels startup',
  { timeout: 12000, skip: process.platform !== 'linux' && 'Linux systemd travel service' },
  async (t) => {
    const root = mkdtempSync('/tmp/companion-service-'),
      base = root + '/.local/share/pi-companion',
      marker = base + '/travel.enabled';
    Object.assign(process.env, {
      HOME: root,
      XDG_RUNTIME_DIR: root,
      XDG_CONFIG_HOME: root + '/.config',
      DBUS_SESSION_BUS_ADDRESS: 'unix:path=' + root + '/no-bus',
      COMPANION_HOME: root + '/data',
      PATH: root + ':' + process.env.PATH,
    });
    mkdirSync(base + '/app', { recursive: true });
    writeFileSync(base + '/app/.installed-by-companion', '');
    for (const file of ['hub.mjs', 'pi-companion-travel.service', 'travel.sh'])
      symlinkSync(process.cwd() + '/' + file, base + '/app/' + file);
    writeFileSync(
      root + '/systemctl',
      `#!/bin/sh\ncase "$2" in is-active) exit 3;; enable|disable|daemon-reload) exit 0;; *) exit 1;; esac\n`,
      { mode: 0o700 },
    );
    const dns = 'test.example.ts.net';
    const s = {
      BackendState: 'Running',
      Self: { Online: true, DNSName: dns, UserID: 77 },
      User: { 77: { LoginName: 'owner@example.com' } },
      CertDomains: [dns],
    };
    writeFileSync(root + '/tailscale', `#!/bin/sh\necho '${JSON.stringify(s)}'\n`, { mode: 0o700 });
    const sock = root + '/pi-companion/serve.sock';
    let child;
    const start = () => {
      child = spawn('bash', ['travel.sh', 'run'], { stdio: 'ignore' });
      return once(child, 'exit');
    };
    t.after(() => {
      child?.kill();
      rmSync(root, { recursive: true, force: true });
    });
    async function ready() {
      for (let n = 0; n < 60 && !existsSync(sock); n++) await sleep(30);
      assert(existsSync(sock), 'no empty dashboard');
    }
    execFileSync('bash', ['travel.sh', 'enable']);
    assert(existsSync(marker));
    assert(existsSync(root + '/.config/systemd/user/pi-companion-travel.service'));
    let stopped = start();
    await ready();
    assert.throws(
      () => execFileSync('bash', ['travel.sh', 'enable'], { stdio: 'pipe' }),
      /Stop the existing dashboard/,
    );
    const wrong = await joinHub('127.0.0.1');
    const denied = once(wrong, 'close');
    const notices = [];
    listenLines(wrong, (msg) => notices.push(msg));
    write(wrong, { version, host: '127.0.0.1', session: 'a'.repeat(36), history: [] });
    await denied;
    assert.match(notices[0].notice, /already on tailscale/);
    async function connect(resuming = false) {
      const peer = await joinHub(undefined, true);
      const events = [];
      listenLines(peer, (e) => events.push(e));
      write(peer, {
        version,
        resuming,
        host: resuming ? 'tailscale:' + dns : undefined,
        session: 'b'.repeat(36),
        history: [],
        state: {},
      });
      for (let i = 0; i < 40 && !events.length; i++) await sleep(25);
      assert(events[0]?.joined);
      assert(!events.some((e) => e.notice?.includes('PIN:')));
      return { peer, events };
    }
    const a = await connect();
    write(a.peer, { pair: true });
    await sleep(80);
    assert(a.events.some((e) => e.notice?.includes('PIN:')));
    write(a.peer, { passkeys: true });
    await sleep(80);
    assert(a.events.some((e) => e.notice?.includes('No saved passkeys')));
    a.peer.destroy();
    await sleep(120);
    assert(existsSync(sock));
    child.kill('SIGKILL');
    await stopped;
    assert(existsSync(marker));
    stopped = start();
    await sleep(600);
    await ready();
    const b = await connect(true);
    write(b.peer, { shutdown: true });
    await stopped;
    assert(!existsSync(sock));
    assert(!existsSync(marker));
    await start();
    assert(!existsSync(sock));
    execFileSync('bash', ['travel.sh', 'disable']);
  },
);
