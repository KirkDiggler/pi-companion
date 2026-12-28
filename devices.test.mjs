import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { request } from 'node:https';
import { startPhone } from './phone.mjs';
import { Board } from './dispatch.mjs';
import { sampleGap, workspace } from './fixture.mjs';

test('parallel browser reviews cannot cancel, use, or displace each other’s confirmation', () => {
  const launched = [];
  const board = new Board(
    (job) => launched.push(job),
    () => {},
    Date.now,
    workspace,
  );
  const id = board.offer({ id: 'source', name: 'Timeline' }, sampleGap);
  const a = board.action({ action: 'review', id }, '1');
  const b = board.action({ action: 'review', id }, '2');
  assert.equal(board.action({ action: 'launch', id, ticket: b.ticket }, '1').status, 409);
  assert.equal(board.action({ action: 'cancel', id, ticket: a.ticket }, '2').status, 409);
  assert.equal(launched.length, 0);
  assert.equal(board.action({ action: 'launch', id, ticket: a.ticket }, '1').status, 202);
  assert.equal(board.action({ action: 'launch', id, ticket: b.ticket }, '2').status, 409);
  assert.equal(launched.length, 1);
});

async function fixture(t) {
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const origin = `https://127.0.0.1:${probe.address().port}`;
  process.env.PI_COMPANION_PORT = String(probe.address().port);
  await new Promise((resolve) => probe.close(resolve));
  const first = Promise.withResolvers(),
    pending = Promise.withResolvers(),
    started = Promise.withResolvers();
  const sent = [];
  const hub = startPhone('127.0.0.1', {
    report: (msg) => first.resolve(msg),
    snapshot: () => ({ sessions: [] }),
    active: () => true,
    onClose() {},
    point: async () => {
      started.resolve();
      return pending.promise;
    },
    upload: async (_, msg, bytes, valid) => {
      started.resolve();
      await pending.promise;
      if (!valid()) return [401, 'Denied'];
      sent.push(msg);
      return [202, 'Sent'];
    },
    send: (_, msg) => {
      sent.push(msg);
      return [202, 'Sent'];
    },
    dispatch: (_, id) => ({ status: 200, id }),
  });
  t.after(() => hub.stop());
  const pin = (msg) => msg.match(/PIN: (\d{10})/)[1];
  function post(path, body, token, extra = {}) {
    return new Promise((resolve, reject) => {
      const req = request(
        origin + path,
        {
          method: 'POST',
          rejectUnauthorized: false,
          headers: {
            origin,
            'content-type': 'text/plain',
            authorization: `Bearer ${token || ''}`,
            ...extra,
          },
        },
        (res) => {
          let text = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => (text += chunk));
          res.on('end', () => resolve({ status: res.statusCode, text }));
        },
      );
      req.on('error', reject);
      req.end(body);
    });
  }
  const original = pin(await first.promise);
  const pair = (code) => post('/pair', code);
  const a = await pair(original);
  assert.equal(a.status, 200);
  return { hub, pin, original, pair, post, token: a.text, sent, pending, started };
}
const id = '1'.repeat(36);
test(
  'photo sends require same origin and live authorization through final delivery',
  { timeout: 5000 },
  async (t) => {
    const { hub, post, token, started, pending, sent } = await fixture(t);
    const path = '/upload/' + id;
    const form = new FormData();
    const png = await (
      await import('sharp')
    )
      .default({ create: { width: 16, height: 16, channels: 3, background: 'green' } })
      .png()
      .toBuffer();
    form.append('photo', new Blob([png]), 'camera.png');
    const req = new Response(form);
    const headers = { 'content-type': req.headers.get('content-type') };
    const data = Buffer.from(await req.arrayBuffer());
    assert.equal((await post(path, data, 'invalid', headers)).status, 401);
    assert.equal(
      (await post(path, data, token, { ...headers, origin: 'https://other.example' })).status,
      403,
    );
    assert.equal((await post(path, 'not an image', token, headers)).status, 400);
    const delivery = post(path, data, token, headers);
    await started.promise;
    hub.revoke('1');
    pending.resolve();
    assert.equal((await delivery).status, 401);
    assert.deepEqual(sent, []);
  },
);
test('active browser outlives four hours without extending idle browser access', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { hub, pin, pair, post, token } = await fixture(t);
  const second = (await pair(pin(hub.pair()))).text;
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  now += 3 * 3600_000;
  assert.equal((await post('/activity', '', token)).status, 204);
  assert.equal((await post('/activity', '', 'bogus')).status, 401);
  now += 3601_000;
  assert.equal((await post('/activity', '', second)).status, 401);
  assert.equal((await post('/send/' + id, 'still working', token)).status, 202);
  assert.deepEqual(
    hub.devices().map((d) => d.id),
    ['1'],
  );
  assert(!hub.closed);
  now += 4 * 3600_000;
  assert.equal((await post('/send/' + id, 'too late', token)).status, 401);
  t.mock.timers.tick(15_000);
  assert(hub.closed);
});
test(
  'rotating, locking or expiring an invitation never revokes an existing browser',
  { timeout: 8000 },
  async (t) => {
    const { hub, pin, original, pair, post, token } = await fixture(t);
    assert.equal((await pair(original)).status, 403);
    const old = pin(hub.pair()),
      current = pin(hub.pair());
    assert.equal((await pair(old)).status, 403);
    for (let i = 0; i < 4; i++) assert.equal((await pair('wrong')).status, 403);
    assert.equal((await pair(current)).status, 403);
    const expired = pin(hub.pair());
    const now = Date.now;
    t.mock.method(Date, 'now', () => now() + 301000);
    assert.equal((await pair(expired)).status, 403);
    assert.equal((await post('/send/' + id, 'still here', token)).status, 202);
    assert(!hub.closed);
  },
);
test(
  'revoke blocks an in-flight map submission, isolates credentials and allows new pairing',
  { timeout: 8000 },
  async (t) => {
    const { hub, pin, pair, post, token, pending, started, sent } = await fixture(t);
    const code = pin(hub.pair());
    const results = await Promise.all([pair(code), pair(code)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 403]);
    const second = results.find((r) => r.status === 200).text;
    assert.notEqual(token, second);
    assert(!JSON.stringify(hub.devices()).includes(second));
    const req = post('/point/' + id + '/' + 'a'.repeat(40), '{}', second);
    await started.promise;
    assert.equal(hub.revoke('999'), false);
    assert.equal(hub.revoke('2'), true);
    pending.resolve('lost authority');
    assert.equal((await req).status, 401);
    assert.deepEqual(sent, []);
    assert.equal((await post('/dispatch', '{}', second)).status, 401);
    assert.equal(JSON.parse((await post('/dispatch', '{}', token)).text).id, '1');
    assert.equal(hub.revoke('1'), true);
    assert.equal(hub.devices().length, 0);
    assert.equal((await pair(pin(hub.pair()))).status, 200);
    assert.equal(hub.devices()[0].id, '3');
  },
);
