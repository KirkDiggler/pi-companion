// Offline browser walk with synthetic public snapshots: no sessions or network.
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
const files = new Map(
  Object.entries({
    '/': 'index.html',
    '/phone.js': 'phone.js',
    '/page.js': 'page.js',
    '/map.js': 'map.js',
    '/board.js': 'board.js',
    '/map.css': 'map.css',
    '/markdown.js': 'node_modules/markdown-it/dist/browser/markdown-it.umd.min.js',
  }),
);
const browser = await chromium.launch({
  executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  headless: true,
  args: ['--disable-background-networking'],
});
try {
  const context = await browser.newContext({
    viewport: { width: 1000, height: 700 },
    serviceWorkers: 'block',
  });
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    const file = url.origin === 'http://probe.invalid' && files.get(url.pathname);
    if (!file) return route.abort();
    const contentType = file.endsWith('.html')
      ? 'text/html'
      : file.endsWith('.css')
        ? 'text/css'
        : 'text/javascript';
    return route.fulfill({ status: 200, contentType, body: readFileSync(file) });
  });
  await context.addInitScript((ids) => {
    if (window.top !== window || location.origin !== 'http://probe.invalid') return;
    sessionStorage.setItem('access', 'synthetic');
    window.fetch = async (url) => {
      const path = new URL(url, location.href).pathname;
      if (path === '/events' || path.startsWith('/events/')) {
        const id = path.split('/')[2];
        return new Response(
          new ReadableStream({
            start(c) {
              const data = id
                ? { history: [{ role: 'user', text: 'Synthetic session ' + id[0] }], waiting: false }
                : {
                    sessions: ids.map((id, i) => ({
                      id,
                      name: 'Synthetic ' + i,
                      running: false,
                      waiting: false,
                    })),
                    version: 'test',
                    work: [],
                  };
              c.enqueue(new TextEncoder().encode(JSON.stringify(data) + '\n'));
            },
          }),
          { status: 200, headers: { 'X-Companion-Device': 'synthetic' } },
        );
      }
      if (path === '/activity') return new Response(null, { status: 204 });
      return new Response(null, { status: 404 });
    };
  }, ids);
  const errors = [];
  context.on('page', (page) => page.on('pageerror', (error) => errors.push(String(error))));
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  await page.goto('http://probe.invalid/', { waitUntil: 'load' });
  await page.evaluate((id) => {
    location.hash = id;
  }, ids[0]);
  await page.waitForFunction((id) => active === id && loaded, ids[0]);
  const draft = 'Unsent synthetic draft\nsecond line';
  await page.locator('#composer textarea').fill(draft);
  const snapshot = {
    running: false,
    waiting: false,
    activity: {
      active: [],
      displays: [
        {
          title: 'Observed jobs',
          state: 'live',
          metrics: [{ label: 'pending', value: 2, tone: 'busy' }],
          rows: [
            {
              slot: 1,
              name: 'Scout',
              state: 'Pending',
              fields: ['Job 1', 'Start seen'],
              done: false,
              warning: false,
            },
          ],
        },
      ],
    },
  };
  const send = (data) => page.evaluate((data) => transcript(data), data);
  await send(snapshot);
  assert.match(await page.locator('#activitySummary').innerText(), /Observed jobs: 2 pending/);
  assert.equal(await page.locator('#currentLine').isHidden(), true);
  // An event observer is additional to the eight configured snapshot providers.
  const full = structuredClone(snapshot);
  for (let i = 1; i <= 8; i++) full.activity.displays.push({ title: `Source ${i}`, state: 'stale' });
  await send(full);
  assert.match(await page.locator('#activitySummary').innerText(), /Source 8: no recent signal/);
  assert.equal(await page.locator('#activityDetails .signal-row').count(), 9);
  await send(snapshot);
  const group = page.locator('.status-group');
  const row = page.locator('.status-record');
  assert.equal(await group.count(), 1);
  assert.equal(await group.evaluate((el) => el.open), true);
  assert.equal(await row.evaluate((el) => el.open), false);
  assert.match(await row.locator('summary').innerText(), /Scout/);
  await row.locator('summary').click();
  assert.equal(await row.evaluate((el) => el.open), true);
  assert.equal(await row.locator('div').innerText(), 'Start seen');
  await group.locator(':scope > summary').click();
  assert.equal(await group.evaluate((el) => el.open), false);
  assert.equal(await row.evaluate((el) => el.open), true, 'folding group does not change row state');
  await page.locator('#activityToggle').click();
  assert.equal(await page.locator('#activityDetails').isHidden(), true);
  assert.equal(await page.locator('#activityToggle').getAttribute('aria-expanded'), 'false');
  await page.locator('#activityToggle').click();
  assert.equal(await group.evaluate((el) => el.open), false, 'outer disclosure is independent');
  await group.locator(':scope > summary').click();
  assert.equal(await row.evaluate((el) => el.open), true);
  // Repainting a changed metric preserves independent group and row folds.
  const updated = structuredClone(snapshot);
  updated.activity.displays[0].metrics[0].value = 3;
  await send(updated);
  assert.equal(await group.evaluate((el) => el.open), true);
  assert.equal(await row.evaluate((el) => el.open), true);
  await group.locator(':scope > summary').click();
  updated.activity.displays[0].metrics[0].value = 4;
  await send(updated);
  assert.equal(await group.evaluate((el) => el.open), false);
  assert.equal(await row.evaluate((el) => el.open), true);
  await group.locator(':scope > summary').click();

  // Current follows an approved running lead action and safe public target.
  const running = structuredClone(updated);
  running.running = true;
  running.activity.focus = true;
  running.activity.groups = [
    {
      heading: 'Reviewing documentation',
      items: [{ label: 'Reading a file', status: 'in progress', target: 'Guide.md' }],
    },
  ];
  await send(running);
  assert.match(await page.locator('#activitySummary').innerText(), /Reviewing documentation/);
  assert.equal(await page.locator('#currentLine span').innerText(), 'Lead · Reading Guide.md');
  running.activity.groups[0].items[0].target = '../private.txt';
  await send(running);
  assert.equal(await page.locator('#currentLine span').innerText(), 'Lead · Reading a file');
  assert.doesNotMatch(await page.locator('#workActivity').innerText(), /private\.txt/);
  running.activity.groups[0].items[0].status = 'finished';
  await send(running);
  assert.equal(await page.locator('#currentLine').isHidden(), true);
  const rowCurrent = structuredClone(updated);
  rowCurrent.activity.displays[0].rows[0].info = 'One run can include multiple steps.';
  rowCurrent.activity.displays[0].rows[0].current = 'Checking job';
  await send(rowCurrent);
  assert.equal(await page.locator('#currentLine span').innerText(), 'Scout · Checking job');
  await row.locator('.brief-trigger').hover();
  assert.match(await page.locator('#briefTip').innerText(), /multiple steps/);
  await page.keyboard.press('Escape');
  assert(await page.locator('#briefTip').isHidden());
  const stale = structuredClone(rowCurrent);
  stale.activity.displays[0] = { title: 'Observed jobs', state: 'stale' };
  await send(stale);
  assert.match(await page.locator('#activitySummary').innerText(), /Observed jobs: no recent signal/);
  assert.equal(await page.locator('#currentLine').isHidden(), true);
  assert.equal(await page.locator('.status-record').count(), 0);
  assert.doesNotMatch(await page.locator('#activityDetails').innerText(), /Scout|4 pending/);
  await send(rowCurrent);
  assert.match(await page.locator('#activitySummary').innerText(), /Observed jobs: 4 pending/);
  assert.equal(await page.locator('#currentLine span').innerText(), 'Scout · Checking job');
  assert.equal(await page.locator('#composer textarea').inputValue(), draft);

  // Switch with all disclosures folded; the other session must start fresh.
  await page.locator('.status-record > summary strong').click();
  await page.locator('.status-group > summary').click();
  await page.locator('#activityToggle').click();
  await page.evaluate((id) => {
    location.hash = id;
  }, ids[1]);
  await page.waitForFunction((id) => active === id && loaded, ids[1]);
  await send(snapshot);
  assert.equal(await page.locator('#activityToggle').getAttribute('aria-expanded'), 'true');
  assert.equal(await page.locator('#activityDetails').isHidden(), false);
  assert.equal(await page.locator('.status-group').evaluate((el) => el.open), true);
  assert.equal(await page.locator('.status-record').evaluate((el) => el.open), false);
  assert.equal(await page.locator('#currentLine').isHidden(), true);
  assert.equal(await page.locator('#composer textarea').inputValue(), '');
  await page.evaluate((id) => {
    location.hash = id;
  }, ids[0]);
  await page.waitForFunction((id) => active === id && loaded, ids[0]);
  assert.equal(await page.locator('#composer textarea').inputValue(), draft);
  assert.deepEqual(errors, []);
  console.log(
    'PASS status walk: independent folding, draft preservation, current, live/stale and session reset',
  );
} finally {
  await browser.close();
}
