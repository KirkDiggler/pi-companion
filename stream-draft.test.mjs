// Synthetic browser coverage for the real NDJSON reader and transcript DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { activity } from './activity.mjs';

const chrome = process.env.CHROME || (process.platform === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  : '/usr/bin/google-chrome');
const missingChrome = !existsSync(chrome);
const skipBrowser = missingChrome && !process.env.CI && !process.env.CHROME
  ? `Chrome not found at ${chrome}; set CHROME to run this test`
  : false;
const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
const assets = new Map([
  ['/', ['index.html', 'text/html']], ['/phone.js', ['phone.js', 'text/javascript']],
  ['/page.js', ['page.js', 'text/javascript']], ['/map.js', ['map.js', 'text/javascript']],
  ['/board.js', ['board.js', 'text/javascript']], ['/map.css', ['map.css', 'text/css']],
  ['/markdown.js', ['node_modules/markdown-it/dist/browser/markdown-it.umd.min.js', 'text/javascript']],
]);
const draft = (text, waiting = false, active = []) => ({
  running: true, waiting, activity: { active, latest: null }, draft: { role: 'assistant', text },
});
const history = Array.from({ length: 45 }, (_, i) => ({ role: 'user', text: `Synthetic history ${i}` }));

test('consecutive draft rendering stays inside a chunk and preserves boundaries', { skip: skipBrowser, timeout: 30000 }, async (t) => {
  assert.ok(!missingChrome, `Chrome required for stream-draft browser test; not found at ${chrome}. Set CHROME to its executable.`);
  const browser = await chromium.launch({ executablePath: chrome, headless: true, args: [
    '--disable-background-networking', '--no-first-run', '--host-resolver-rules=MAP * ~NOTFOUND',
  ] });
  t.after(() => browser.close());
  async function fixture() {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
    t.after(() => context.close());
    await context.route('**/*', (route) => {
      const u = new URL(route.request().url());
      const asset = u.origin === 'http://probe.invalid' && assets.get(u.pathname);
      if (!asset) return route.abort();
      return route.fulfill({ contentType: asset[1], body: readFileSync(asset[0]) });
    });
    await context.addInitScript(({ ids }) => {
      if (!sessionStorage.getItem('fixture-started')) {
        sessionStorage.setItem('fixture-started', 'yes');
        sessionStorage.setItem('access', 'synthetic');
      }
      const original = window.fetch.bind(window), enc = new TextEncoder(), streams = {};
      const trace = [], renders = [];
      const originalReplace = Element.prototype.replaceChildren;
      Element.prototype.replaceChildren = function (...children) {
        if (this.id === 'draft') renders.push(children.map((c) => c.textContent).join(''));
        return originalReplace.apply(this, children);
      };
      window.fixture = {
        trace, renders, streams,
        reset() { trace.length = renders.length = 0; },
        raw(id, raw) { streams[id].enqueue(enc.encode(raw)); },
        send(id, events) { this.raw(id, events.map((x) => JSON.stringify(x)).join('\n') + '\n'); },
      };
      window.fetch = async (url, options = {}) => {
        const path = new URL(url, location.href).pathname;
        if (path === '/events' || path.startsWith('/events/')) {
          const body = new ReadableStream({
            start(controller) {
              if (path === '/events') controller.enqueue(enc.encode(JSON.stringify({
                sessions: ids.map((id) => ({ id, name: 'Synthetic', running: true, waiting: false })),
                version: 'fixture', work: [],
              }) + '\n'));
              else {
                streams[path.slice(8)] = controller;
                controller.enqueue(enc.encode(JSON.stringify({ history: [], waiting: false }) + '\n'));
              }
              options.signal?.addEventListener('abort', () => {
                try { controller.error(new DOMException('Aborted', 'AbortError')); } catch {}
              }, { once: true });
            },
          });
          return new Response(body, { headers: { 'X-Companion-Device': 'fixture' } });
        }
        if (path.startsWith('/map/')) return Response.json({ revision: 'a'.repeat(40), current: 'a'.repeat(40), revisions: [{ id: 'a'.repeat(40), summary: 'Fixture' }], panels: [] });
        if (path === '/activity') return new Response(null, { status: 204 });
        if (path.startsWith('/image/')) return new Response('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="red"/></svg>', { headers: { 'Content-Type': 'image/svg+xml' } });
        return original(url, options);
      };
    }, { ids });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    await page.goto('http://probe.invalid/#' + ids[0]);
    await page.waitForFunction((id) => fixture.streams[id] && !document.querySelector('#live').hidden, ids[0]);
    // Observe the actual handler, including its non-draft side effects and order.
    await page.evaluate(() => {
      const original = transcript;
      transcript = function (...args) {
        const result = original.apply(this, args);
        fixture.trace.push({ data: args[0], waiting, activity: workActivity,
          disabled: document.querySelector('#composer button').disabled,
          label: document.querySelector('#workActivity').textContent,
          recent: [...document.querySelectorAll('#activityDetails li')].map((item) => item.textContent),
          main: document.querySelector('main').textContent });
        return result;
      };
      fixture.reset();
    });
    return { page, errors };
  }
  const { page, errors } = await fixture();
  // Live rows use only browser-allowlisted activity labels and explicit receipts.
  const safeActivity = { active: [], latest: 'Page updated', recent: ['Tool finished', 'Tool failed', 'Tool outcome unknown', 'Page updated', 'Map update outcome unknown'], groups: [
    { heading: 'Reviewing documentation', items: [
      { label: 'Reading a file', target: 'README.md', status: 'in progress' },
      { label: 'Reading a file', target: 'settings.txt', status: 'finished', path: '/private/secret' },
      { label: 'Reading a file', target: 'README.md', status: 'failed' },
      { label: 'Page update', status: 'finished', receipt: 'updated' },
      { label: 'Map update', status: 'finished', receipt: 'unknown' },
      { label: 'Page update', status: 'failed' },
      { label: 'Reading a file', target: 'README.md', status: 'not completed' },
      { label: 'Reading /private/secret', status: 'finished' },
      { label: 'Editing a file', target: 'bad/private', status: 'finished' },
    ] },
    { heading: 'Running tests', items: [{label: 'Running a command', status: 'finished'}] },
    { heading: '/private/secret', items: [{label: 'Writing a file', status: 'finished'}] },
  ] };
  await page.evaluate(([id, state]) => { fixture.reset(); fixture.send(id, [state]); }, [ids[0], { ...draft('safe'), activity: safeActivity }]);
  await page.waitForFunction(() => fixture.trace.length === 1);
  assert.deepEqual(await page.locator('#activityDetails .activity-action').allTextContents(), [
    'Reading README.md', 'Read settings.txt', 'Could not read README.md', 'Updated the Page', 'Map update outcome unknown', 'Page update outcome unknown', 'Reading README.md · outcome unknown', 'Edited a file', 'Ran a command', 'Wrote a file'
  ]);
  const rejectedGroup = page.locator('#activityDetails .activity-group').nth(2);
  assert.equal(await rejectedGroup.locator('.activity-group-head').innerText(), 'Activity');
  assert.equal(await rejectedGroup.locator('.activity-action').innerText(), 'Wrote a file');
  const panel = await page.locator('#workActivity').innerText();
  assert.equal(panel.split('Reviewing documentation').length - 1, 1);
  assert.match(panel, /Running tests/);
  assert.doesNotMatch(panel, /private|secret/);
  assert.doesNotMatch(await page.locator('#workActivity').evaluate((el) => el.outerHTML), /private|secret/);
  assert.deepEqual(await page.locator('#activityDetails li').allTextContents(), ['Tool failed', 'Tool outcome unknown']);
  assert.doesNotMatch(panel, /Finished means|Tool finished/);
  assert.doesNotMatch(panel, /Latest observed · Page updated/);
  assert.equal((panel.match(/Updated the Page/g) || []).length, 1);
  await page.evaluate(() => { connected = false; paintActivity(); });
  assert.match(await page.locator('#workActivity').innerText(), /Connection lost · activity unavailable/);
  assert.match(await page.locator('#workActivity').innerText(), /Last known activity; status may be out of date/);
  assert.deepEqual(await page.locator('#activityDetails li').allTextContents(), ['Tool failed', 'Tool outcome unknown']);
  await page.evaluate(() => { connected = true; paintActivity(); });
  await page.evaluate(([id, state]) => { fixture.reset(); fixture.send(id, [state]); }, [ids[0], { ...draft('fallback'), activity: {active: [], latest: null, recent: ['Tool finished']} }]);
  await page.waitForFunction(() => fixture.trace.length === 1);
  assert.deepEqual(await page.locator('#activityDetails li').allTextContents(), ['Tool finished']);
  await page.evaluate(() => { connected = false; paintActivity(); });
  assert.match(await page.locator('#workActivity').innerText(), /Last known recent activity/);
  assert.deepEqual(await page.locator('#activityDetails li').allTextContents(), ['Tool finished']);
  await page.evaluate(() => { connected = true; paintActivity(); });
  await page.evaluate(() => fixture.reset());
  // A tool-free turn must not present the prior focus as current or hide an unknown.
  const old = { active: [], latest: 'Page update outcome unknown', recent: ['Page update outcome unknown'], focus: false,
    groups: [{ heading: 'Running tests', items: [{ label: 'Page update', status: 'finished', receipt: 'unknown' }] }] };
  await page.evaluate(([id, state]) => { fixture.reset(); fixture.send(id, [state]); }, [ids[0], { ...draft('new turn'), activity: old }]);
  await page.waitForFunction(() => fixture.trace.length === 1);
  assert.equal(await page.locator('#activitySummary').innerText(), 'Pi is working · Page update outcome unknown');
  assert.match(await page.locator('#activityDetails').innerText(), /Previous · Running tests/);
  assert.equal((await page.locator('#activityDetails').innerText()).split('Page update outcome unknown').length - 1, 1);
  await page.evaluate(([id, state]) => { fixture.reset(); fixture.send(id, [state]); }, [ids[0], { ...draft('idle'), running: false, activity: old }]);
  await page.waitForFunction(() => fixture.trace.length === 1);
  assert.equal(await page.locator('#activitySummary').innerText(), 'Latest observed · Page update outcome unknown');
  await page.evaluate(() => fixture.reset());
  // Use the actual bridge activity shape, including a nonempty recent list.
  const compatTracker = activity();
  compatTracker.start('compat', 'bash'); compatTracker.end('compat', false);
  const compatActivity = compatTracker.view();
  assert.deepEqual(compatActivity.recent, ['Tool finished']);
  // Simulate a browser without the newer Object.hasOwn API.
  await page.evaluate(([id, messages]) => {
    window.savedHasOwn = Object.hasOwn;
    Object.hasOwn = undefined;
    if (!textDraftState(messages[0])) throw Error('real activity snapshot rejected');
    fixture.send(id, messages);
  }, [ids[0], ['one', 'two', 'three'].map((text) => ({ ...draft(text), activity: compatActivity }))]);
  await page.waitForFunction(() => fixture.trace.length === 3, null, { timeout: 3000 });
  await page.evaluate(() => { Object.hasOwn = window.savedHasOwn; });
  let result = await page.evaluate(() => ({ trace: fixture.trace, renders: fixture.renders, draft: document.querySelector('#draft').textContent }));
  assert.deepEqual(result.trace.map((x) => x.data.draft.text), ['one', 'two', 'three']);
  assert.equal(result.renders.length, 1, 'only the final draft in a burst should render');
  assert.match(result.draft, /three/);

  // Use snapshots produced by the actual activity tracker: generic successes
  // change recent without changing active or latest. Group rows show every
  // action while duplicate generic successes stay hidden.
  const tracker = activity();
  tracker.start('first', 'bash'); tracker.end('first', false);
  const firstActivity = tracker.view();
  tracker.start('second', 'bash'); tracker.end('second', false);
  const secondActivity = tracker.view();
  assert.deepEqual(firstActivity, { active: [], latest: null, recent: ['Tool finished'], focus: true, groups: [{ heading: 'Activity', items: [{ label: 'Running a command', status: 'finished' }] }] });
  assert.deepEqual(secondActivity, { active: [], latest: null, recent: ['Tool finished', 'Tool finished'], focus: true, groups: [{ heading: 'Activity', items: [{ label: 'Running a command', status: 'finished' }, { label: 'Running a command', status: 'finished' }] }] });
  const withActivity = (text, activity) => ({ ...draft(text), activity });
  await page.evaluate(([id, events]) => { fixture.reset(); fixture.send(id, events); },
    [ids[0], [withActivity('same one', firstActivity), withActivity('same two', firstActivity)]]);
  await page.waitForFunction(() => fixture.trace.length === 2);
  result = await page.evaluate(() => ({ trace: fixture.trace, renders: fixture.renders }));
  assert.equal(result.renders.length, 1, 'real activity.view snapshots with unchanged recent should coalesce');
  assert.deepEqual(result.trace.map((x) => x.data.activity.recent), [firstActivity.recent, firstActivity.recent]);
  assert.deepEqual(result.trace.map((x) => x.recent), [[], []]);
  await page.locator('#activityToggle').click();
  await page.evaluate(([id, events]) => { fixture.reset(); fixture.send(id, events); },
    [ids[0], [withActivity('before recent', firstActivity), withActivity('after recent', secondActivity)]]);
  await page.waitForFunction(() => fixture.trace.length === 2);
  result = await page.evaluate(() => ({ trace: fixture.trace, renders: fixture.renders }));
  assert.equal(result.renders.length, 2, 'a recent change must fall back to rendering both drafts');
  assert.deepEqual(result.trace.map((x) => x.data.activity.recent), [firstActivity.recent, secondActivity.recent]);
  assert.deepEqual(result.trace.map((x) => x.recent), [[], []]);
  assert.deepEqual(await page.locator('#activityDetails li').allTextContents(), []);
  assert.deepEqual(await page.locator('#activityDetails .activity-action').allTextContents(), ['Ran a command', 'Ran a command']);
  await page.locator('#activityToggle').click();

  for (const [a, b] of [
    [firstActivity, { ...firstActivity, focus: false }],
    [firstActivity, { ...firstActivity, groups: [{ heading: 'Running tests', items: firstActivity.groups[0].items }] }],
    [{ active: [], latest: null, recent: ['Tool finished', 'Tool failed'] }, { active: [], latest: null, recent: ['Tool failed', 'Tool finished'] }],
    [{ active: [], latest: null }, { active: [], latest: null, recent: [] }],
    [{ active: [], latest: null, recent: ['Tool finished', 1] }, { active: [], latest: null, recent: ['Tool finished', 1] }],
    [{ active: [], latest: null, recent: null }, { active: [], latest: null, recent: null }],
    [{ active: [], latest: null, recent: [], future: true }, { active: [], latest: null, recent: [], future: true }],
  ]) {
    await page.evaluate(([id, events]) => { fixture.reset(); fixture.send(id, events); },
      [ids[0], [withActivity('fallback one', a), withActivity('fallback two', b)]]);
    await page.waitForFunction(() => fixture.trace.length === 2);
    assert.equal(await page.evaluate(() => fixture.renders.length), 2, 'different or unrecognized activity falls back');
  }

  // Distinct state, completed messages, history, map change and a draft lacking the
  // exact supported shape must remain in sequence and must not be swallowed.
  const reply = { role: 'assistant', text: 'Map answer', mapReply: { questionId: 'q', replyId: 'r', revision: 'a'.repeat(40), panel: 'p', anchor: 'a', name: 'Map' } };
  const mixed = [
    { history: [{ role: 'user', text: 'History' }], waiting: false },
    draft('before waiting'), draft('waiting', true), draft('tool', false, ['Tool 1']),
    { running: true, waiting: false, activity: { active: ['Tool 1'], latest: null }, append: { role: 'assistant', text: 'Finished' } },
    { artifactChanged: 'map' }, { waiting: false, append: reply },
    { ...draft('unknown'), future: true }, draft('before interruption'),
    { running: false, waiting: false, activity: { active: [], latest: null } },
    { grant: true }, draft('after interruption'),
  ];
  await page.evaluate(([id, mixed]) => { fixture.reset(); fixture.send(id, mixed); }, [ids[0], mixed]);
  await page.waitForFunction(() => fixture.trace.length === 10);
  result = await page.evaluate(() => ({ trace: fixture.trace, renders: fixture.renders, refs: views.get(active).refs, main: document.querySelector('main').textContent }));
  assert.deepEqual(result.trace.map((x) => x.data), mixed.filter((x) => !x.artifactChanged && !x.grant));
  assert.equal(result.trace[2].disabled, true);
  assert.match(result.trace[3].label, /Tool 1/);
  assert.match(result.main, /History[\s\S]*Finished[\s\S]*Map answer/);
  assert.equal(result.refs.length, 1);
  assert.equal(result.renders.length, 10);
  assert.equal(await page.locator('#grant').evaluate((element) => element.hidden), false);
  assert.match(await page.locator('#draft').textContent(), /after interruption/);

  // Each pair differs in exactly one state field, not in draft text. Keeping
  // these separate makes every equality guard independently observable.
  const boundaryPairs = [
    ['running', draft('running boundary'), { ...draft('running boundary'), running: false }],
    ['latest', draft('latest boundary'), { ...draft('latest boundary'), activity: { active: [], latest: 'Tool finished' } }],
    ['active length', draft('length boundary', false, ['Tool 1']), draft('length boundary', false, ['Tool 1', 'Tool 2'])],
    ['active label', draft('label boundary', false, ['Tool 1']), draft('label boundary', false, ['Tool 2'])],
  ];
  for (const [field, first, second] of boundaryPairs) {
    await page.evaluate(([id, events]) => {
      const scroll = document.querySelector('#chatScroll');
      scroll.scrollTop = scroll.scrollHeight;
      fixture.reset();
      fixture.send(id, events);
    }, [ids[0], [first, second]]);
    await page.waitForFunction(() => fixture.trace.length === 2);
    const boundary = await page.evaluate(() => ({ trace: fixture.trace, renders: fixture.renders }));
    assert.deepEqual(boundary.trace.map((entry) => entry.data), [first, second], `${field}: both records handled in order`);
    assert.equal(boundary.renders.length, 2, `${field}: both drafts must render`);
    assert.ok(boundary.renders.every((render) => render.includes(first.draft.text)), `${field}: both renders contain the draft`);
  }

  // Unknown activity shapes and non-finite JSON numbers fail closed, even when
  // JSON.stringify would equate their values (Infinity and null).
  const strange = '{"running":true,"waiting":false,"activity":{"active":[],"future":1e999},"draft":{"role":"assistant","text":"odd one"}}\n' +
    '{"running":true,"waiting":false,"activity":{"active":[],"future":null},"draft":{"role":"assistant","text":"odd two"}}\n';
  await page.evaluate(([id, raw]) => { fixture.reset(); fixture.raw(id, raw); }, [ids[0], strange]);
  await page.waitForFunction(() => fixture.trace.length === 2);
  assert.equal(await page.evaluate(() => fixture.renders.length), 2);

  // A record split over chunks is not rendered until complete. A complete draft in
  // an earlier read is never deferred in hope of a later one.
  await page.evaluate(([id, d]) => { fixture.reset(); fixture.send(id, [d]); }, [ids[0], draft('earlier chunk')]);
  await page.waitForFunction(() => fixture.trace.length === 1);
  const partial = JSON.stringify(draft('later chunk'));
  await page.evaluate(([id, part]) => fixture.raw(id, part), [ids[0], partial.slice(0, 15)]);
  await page.waitForTimeout(80);
  assert.equal(await page.evaluate(() => fixture.trace.length), 1);
  await page.evaluate(([id, part]) => fixture.raw(id, part + '\n'), [ids[0], partial.slice(15)]);
  await page.waitForFunction(() => fixture.trace.length === 2);
  assert.equal(await page.evaluate(() => fixture.renders.length), 2);

  // Images must be processed and cleared, never treated as text-only drafts.
  await page.evaluate(([id, d]) => { fixture.reset(); fixture.send(id, [{ ...d, draft: { role: 'assistant', image: 'synthetic', text: 'Photo' } }, draftForFixture('plain one'), draftForFixture('plain two')]);
    function draftForFixture(text) { return { running: true, waiting: false, activity: { active: [], latest: null }, draft: { role: 'assistant', text } }; }
  }, [ids[0], draft('unused')]);
  await page.waitForFunction(() => fixture.trace.length === 3);
  assert.equal(await page.evaluate(() => fixture.renders.length), 3);
  assert.equal(await page.locator('#draft .photo').count(), 0);
  await page.evaluate(([id, d]) => fixture.send(id, [{ ...d, draft: { role: 'assistant', image: 'synthetic', text: 'Photo' } }]), [ids[0], draft('unused')]);
  await page.waitForFunction(() => document.querySelector('#draft .photo') && !document.querySelector('#draft .photo').disabled);
  await page.locator('#draft .photo').click();
  assert.equal(await page.locator('#imageViewer').evaluate((element) => element.open), true);
  await page.evaluate(([id, events]) => { fixture.reset(); fixture.send(id, events); }, [ids[0], [draft('after photo one'), draft('after photo two')]]);
  await page.waitForFunction(() => fixture.trace.length === 2);
  assert.equal(await page.locator('#imageViewer').evaluate((element) => element.open), false);
  assert.equal(await page.evaluate(() => fixture.renders.length), 2);

  // Verify both scroll modes in split view: at bottom may coalesce; scrolled up
  // renders each snapshot so a shrinking draft cannot change the follow decision.
  await page.evaluate((id) => { location.hash = id + '/map/' + 'a'.repeat(40); }, ids[0]);
  await page.waitForFunction(() => document.querySelector('#edition').textContent.includes('No shape map'));
  await page.evaluate((id) => fixture.send(id, [{ artifactChanged: 'map' }]), ids[0]);
  await page.waitForFunction(() => document.querySelector('#edition').textContent.includes('New revision available'));
  assert.equal(await page.locator('#latest').isVisible(), true);
  await page.evaluate(([id, history]) => fixture.send(id, [{ history, waiting: false }]), [ids[0], history]);
  await page.waitForFunction(() => document.querySelectorAll('main article').length === 45);
  await page.evaluate(() => { const s = document.querySelector('#chatScroll'); s.scrollTop = 0; fixture.reset(); });
  await page.evaluate(([id, events]) => fixture.send(id, events), [ids[0], [draft('paused one'), draft('paused two')]]);
  await page.waitForFunction(() => fixture.trace.length === 2);
  result = await page.evaluate(() => ({ top: document.querySelector('#chatScroll').scrollTop, renders: fixture.renders.length }));
  assert.equal(result.top, 0);
  assert.equal(result.renders, 2);
  await page.evaluate(() => { const s = document.querySelector('#chatScroll'); s.scrollTop = s.scrollHeight; fixture.reset(); });
  await page.evaluate(([id, events]) => fixture.send(id, events), [ids[0], [draft('follow one'), draft('follow two')]]);
  await page.waitForFunction(() => fixture.trace.length === 2);
  result = await page.evaluate(() => { const s = document.querySelector('#chatScroll'); return { gap: s.scrollHeight - s.scrollTop - s.clientHeight, renders: fixture.renders.length }; });
  assert.equal(result.renders, 1);
  assert.ok(result.gap <= 1, `follow gap ${result.gap}`);

  // On a narrow workspace the chat is hidden; all drafts and non-draft events
  // still take the normal path, and the last state appears on returning to chat.
  await page.setViewportSize({ width: 390, height: 820 });
  await page.waitForFunction(() => document.querySelector('#live').hidden);
  const hidden = [draft('hidden one'), draft('hidden two'),
    { running: true, waiting: false, activity: { active: [], latest: null }, append: { role: 'assistant', text: 'Hidden completion' } },
    draft('hidden waiting', true), draft('hidden final')];
  await page.evaluate(([id, events]) => { fixture.reset(); fixture.send(id, events); }, [ids[0], hidden]);
  await page.waitForFunction(() => fixture.trace.length === 5);
  result = await page.evaluate(() => ({ trace: fixture.trace, renders: fixture.renders.length }));
  assert.deepEqual(result.trace.map((entry) => entry.data), hidden);
  assert.equal(result.renders, 5);
  assert.equal(result.trace[3].disabled, true);
  await page.evaluate((id) => { location.hash = id; }, ids[0]);
  await page.waitForFunction(() => !document.querySelector('#live').hidden);
  assert.match(await page.locator('#draft').textContent(), /hidden final/);
  assert.match(await page.locator('main').textContent(), /Hidden completion/);

  await page.evaluate((id) => { location.hash = id; }, ids[1]);
  await page.waitForFunction((id) => !!fixture.streams[id], ids[1]);
  await page.evaluate(([old, id]) => {
    try { fixture.send(old, [{ append: { role: 'assistant', text: 'STALE' } }]); } catch {}
    fixture.send(id, [{ history: [{ role: 'user', text: 'New session' }], waiting: false }]);
  }, ids);
  await page.waitForFunction(() => document.querySelector('main').textContent.includes('New session'));
  assert.doesNotMatch(await page.locator('main').textContent(), /STALE/);
  await page.evaluate((id) => fixture.send(id, [{ revoked: true }, { append: { role: 'assistant', text: 'AFTER REVOKE' } }]), ids[1]);
  await page.waitForURL('http://probe.invalid/');
  assert.equal(await page.evaluate(() => sessionStorage.getItem('access')), null);
  assert.doesNotMatch(await page.locator('main').textContent(), /AFTER REVOKE/);
  assert.deepEqual(errors, []);

  const malformed = await fixture();
  await malformed.page.evaluate(([id, d]) => { fixture.reset(); fixture.raw(id, JSON.stringify(d) + '\nnot-json\n' + JSON.stringify({ append: { role: 'assistant', text: 'AFTER ERROR' } }) + '\n'); }, [ids[0], draft('before error')]);
  await malformed.page.waitForFunction(() => fixture.trace.length === 1);
  await malformed.page.waitForTimeout(100);
  assert.match(await malformed.page.locator('#draft').textContent(), /before error/);
  assert.doesNotMatch(await malformed.page.locator('main').textContent(), /AFTER ERROR/);
  assert.deepEqual(malformed.errors, []);
});
