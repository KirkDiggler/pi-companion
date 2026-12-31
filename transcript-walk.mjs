// Disposable offline synthetic browser walk: no Pi session, service, or user data.
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { activity } from './activity.mjs';
const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
const files = new Map(Object.entries({ '/':'index.html', '/phone.js':'phone.js', '/page.js':'page.js', '/map.js':'map.js', '/board.js':'board.js', '/map.css':'map.css', '/markdown.js':'node_modules/markdown-it/dist/browser/markdown-it.umd.min.js' }));
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: true, args: ['--disable-background-networking'] });
try {
  const context = await browser.newContext({ viewport: { width: 1000, height: 700 }, serviceWorkers: 'block' });
  await context.route('**/*', route => {
    const url = new URL(route.request().url()), file = files.get(url.pathname);
    if (url.origin === 'http://probe.invalid' && url.pathname === '/diagram') return route.fulfill({contentType:'text/html', body:`<script>onmessage = e => { if (e.data === 'settle') parent.postMessage({height: 600}, '*'); }<\/script>`});
    if (url.origin !== 'http://probe.invalid' || !file) return route.abort();
    const type = file.endsWith('.html') ? 'text/html' : file.endsWith('.css') ? 'text/css' : 'text/javascript';
    return route.fulfill({ status: 200, contentType: type, body: readFileSync(file) });
  });
  await context.addInitScript(ids => {
    if (window.top !== window || location.origin !== 'http://probe.invalid') return;
    sessionStorage.setItem('access', 'synthetic');
    const native = fetch.bind(window), streams = {};
    window.synthetic = { streams, histories: {}, emit(id, data) { streams[id].enqueue(new TextEncoder().encode(JSON.stringify(data) + '\n')); }, emitMany(id, records) { streams[id].enqueue(new TextEncoder().encode(records.map(JSON.stringify).join('\n') + '\n')); }, close(id) { streams[id].close(); } };
    window.fetch = async (url, options) => {
      const path = new URL(url, location.href).pathname;
      if (path === '/events' || path.startsWith('/events/')) {
        const id = path.split('/')[2];
        return new Response(new ReadableStream({ start(c) {
          if (!id) { streams.root = c; c.enqueue(new TextEncoder().encode(JSON.stringify({ sessions: ids.map((id, i) => ({ id, name: 'Synthetic ' + i, running: false, waiting: false })), version: 'test', work: [] }) + '\n')); }
          else { streams[id] = c; c.enqueue(new TextEncoder().encode(JSON.stringify({ history: window.synthetic.histories[id] || [], waiting: false }) + '\n')); }
        }}), { status: 200, headers: { 'X-Companion-Device': 'synthetic' } });
      }
      if (path === '/activity') return new Response(null, { status: 204 });
      return native(url, options);
    };
  }, ids);
  const errors = [];
  context.on('page', opened => opened.on('pageerror', e => errors.push(String(e))));
  const page = await context.newPage();
  const history = Array.from({ length: 2000 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `Message ${i} with **markdown**` }));
  const ref = { questionId: 'q', revision: 'a'.repeat(40), panel: 'p', anchor: 'a', name: 'Old point' };
  history[0] = { role: 'user', text: 'Oldest map question', mapQuestion: ref, inherited: true };
  history[1] = { role: 'assistant', text: 'Oldest map answer', mapReply: {...ref, replyId: 'r'}, inherited: true };
  history[2] = { role: 'assistant', text: 'Prior map link', mapLink: {source:{...ref, replyId:'r'}, revision:'b'.repeat(40), panel:'p', anchor:'a', name:'New point'} };
  await page.goto('http://probe.invalid/', { waitUntil: 'load' });
  await page.evaluate(({ids, history}) => { synthetic.histories[ids[0]] = history; synthetic.histories[ids[1]] = Array.from({length:120}, (_, i) => ({role:i % 2 ? 'assistant' : 'user',text:(i % 2 ? 'Earlier reply ' : 'Other session ') + i})); location.hash = ids[0]; }, {ids, history});
  await page.waitForFunction(() => document.querySelectorAll('main article').length > 0);
  const composer = page.locator('#composer textarea');
  await page.evaluate(() => {
    const originalFetch = window.fetch;
    synthetic.restoreComposer = () => {
      window.fetch = originalFetch;
      delete synthetic.sent;
      delete synthetic.restoreComposer;
    };
    synthetic.sent = [];
    window.fetch = async (url, options) => {
      if (!String(url).startsWith('/send/')) return originalFetch(url, options);
      synthetic.sent.push(options.body);
      return new Response('Submitted');
    };
  });
  await composer.fill('line one');
  await composer.press('Enter');
  await composer.press('Shift+Enter');
  await composer.pressSequentially('line two');
  assert.equal(await composer.inputValue(), 'line one\n\nline two');
  for (const guard of ['isComposing', 'repeat', 'altKey', 'shiftKey', 'metaKey'])
    await composer.dispatchEvent('keydown', { key: 'Enter', ctrlKey: true, [guard]: true });
  await composer.evaluate(el => {
    const prevent = e => e.preventDefault();
    el.addEventListener('keydown', prevent, { capture: true, once: true });
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }));
  });
  assert.deepEqual(await page.evaluate(() => synthetic.sent), []);
  assert.equal(await page.locator('#composer button').getAttribute('aria-keyshortcuts'), 'Control+Enter');
  assert.equal(await page.locator('#composer button').getAttribute('title'), 'Ctrl+Enter');
  await composer.press('Control+Enter');
  assert.deepEqual(await page.evaluate(() => synthetic.sent), ['line one\n\nline two']);
  await page.evaluate(() => { selected().running = true; controls(); });
  await composer.fill('follow up');
  assert.equal(await page.locator('#composer button').innerText(), 'Follow up');
  await composer.press('Control+Enter');
  // The previous submission must not mask a missing waiting-state guard.
  await page.waitForFunction(() => views.get(active)?.sending === false);
  await page.evaluate(() => { selected().running = false; controls(); });
  await composer.fill('held');
  assert.equal(await page.locator('#composer button').isEnabled(), true);
  // Use the real waiting state so a concurrent controls() repaint cannot re-enable Send.
  await page.evaluate(() => { selected().waiting = true; controls(); });
  assert.equal(await page.locator('#composer button').isDisabled(), true);
  await composer.press('Control+Enter');
  assert.equal(await composer.inputValue(), 'held');
  assert.deepEqual(await page.evaluate(() => synthetic.sent), ['line one\n\nline two', 'follow up']);
  await composer.fill('');
  await page.evaluate(() => { selected().waiting = false; synthetic.restoreComposer(); controls(); });
  console.log('PASS Ctrl+Enter sends and follows up; newline, composition, repeat and disabled guards');
  // The control's accessible name includes its visible summary; outcomes have no ordinals.
  await page.evaluate(() => transcript({ activity: { active: [], latest: 'Page updated', recent: ['Page updated', 'Tool finished'] } }));
  await page.getByRole('button', { name: 'Session activity · Latest observed · Page updated', exact: true }).waitFor();
  await page.locator('#activityToggle').click();
  assert.equal(await page.locator('#activityDetails ul li').count(), 2);
  assert.equal(await page.locator('#activityDetails ol').count(), 0);
  await page.evaluate(() => { connected = false; paintActivity(); });
  assert.equal(await page.locator('#activityDetails').getByText('Last known · Page updated', { exact: true }).count(), 1);
  assert.equal(await page.locator('#activityDetails').getByText('Last known recent activity', { exact: true }).count(), 1);
  await page.evaluate(() => { connected = true; paintActivity(); });
  await page.locator('#activityToggle').click();
  assert.equal(await page.locator('main article').count(), 50);
  assert.equal(await page.locator('main article').first().innerText().then(s => s.includes('Message 1950')), true);
  assert.equal(await page.evaluate(() => views.get(active).refs.some(ref => ref.body === 'Oldest map question')), true);
  await page.evaluate(() => { mapDoc = { revision: 'a'.repeat(40) }; sheet = { id: 'p' }; focusItem = { id: 'a' }; showThread(); });
  assert.match(await page.locator('#threads').innerText(), /Oldest map question/);
  assert.match(await page.locator('#threads').innerText(), /Oldest map answer/);
  await page.evaluate(() => { mapDoc = { revision: 'b'.repeat(40) }; showThread(); });
  assert.match(await page.locator('#threads').innerText(), /Prior exchange/);
  assert.match(await page.locator('#threads').innerText(), /Oldest map answer/);
  await page.fill('#composer textarea', 'unsent draft');
  await page.evaluate(() => scrollTo(0, 300));
  const anchor = await page.locator('main article').first().evaluate(el => el.getBoundingClientRect().top);
  await page.locator('#loadEarlier').evaluate(el => el.click());
  assert.equal(await page.locator('main article').count(), 100);
  assert(Math.abs((await page.locator('main article').nth(50).evaluate(el => el.getBoundingClientRect().top)) - anchor) < 3, 'prepend preserves reading anchor');
  await page.evaluate(id => synthetic.emit(id, {append:{role:'assistant',text:'Concurrent append'},waiting:false}), ids[0]);
  await page.locator('#loadNewer').waitFor();
  await page.locator('#loadNewer').evaluate(el => el.click());
  await page.getByText('Concurrent append').waitFor();
  await page.evaluate(id => { synthetic.histories[id].push({role:'assistant',text:'Concurrent append'}, {role:'user',text:'While disconnected'}); synthetic.close(id); }, ids[0]);
  await page.waitForFunction(() => document.querySelector('#newerCount').textContent.includes('1 newer'), null, {timeout:7000});
  await page.locator('#loadNewer').evaluate(el => el.click());
  await page.getByText('While disconnected').waitFor();
  assert.equal(await page.locator('main article').count(), 102);
  assert.equal(await page.getByText('Concurrent append').count(), 1);
  assert.equal(await page.inputValue('#composer textarea'), 'unsent draft');
  // A session change must reset both the disclosure state and the actual hidden property.
  await page.evaluate(() => transcript({ activity: { active: [], latest: 'Page updated', recent: ['Page updated'] } }));
  await page.locator('#activityToggle').click();
  assert.equal(await page.locator('#activityToggle').getAttribute('aria-expanded'), 'false');
  assert.equal(await page.locator('#activityDetails').evaluate(el => el.hidden), true);
  await page.evaluate(id => location.hash = id, ids[1]);
  await page.getByText('Earlier reply 119', {exact:false}).waitFor();
  assert.equal(await page.locator('#activityToggle').getAttribute('aria-expanded'), 'true');
  assert.equal(await page.locator('#activityDetails').evaluate(el => el.hidden), false);
  assert.equal(await page.locator('main article').count(), 50);
  await page.setViewportSize({ width: 1280, height: 700 });
  await page.evaluate(() => { artifactOpen = true; workarea.classList.add('split'); chatScroll.scrollTop = 180; });
  const multilineDraft = 'private multiline draft\nsecond line\nthird line';
  await page.fill('#composer textarea', multilineDraft);
  await page.evaluate(id => synthetic.emit(id, {activity:{active:['Page update 1'], recent:['Tool finished']},waiting:false}), ids[1]);
  await page.getByText('1 activity in progress').first().waitFor();
  const splitAnchor = await page.locator('main article').first().evaluate(el => el.getBoundingClientRect().top);
  await page.locator('#loadEarlier').evaluate(el => el.click());
  assert.equal(await page.locator('main article').count(), 100);
  assert(Math.abs((await page.locator('main article').nth(50).evaluate(el => el.getBoundingClientRect().top)) - splitAnchor) < 3, 'split pane anchor survives prepend');
  assert.equal(await page.getByText('Earlier reply 21', {exact:true}).count(), 1, 'loaded earlier replies remain accessible');
  // Keep a visible loaded reply as the reading marker through resize, activity and a live message.
  await page.getByText('Earlier reply 41', {exact:true}).evaluate(el => { chatScroll.scrollTop += el.getBoundingClientRect().top - chatScroll.getBoundingClientRect().top - 100; });
  const marker = page.getByText('Earlier reply 41', {exact:true});
  const position = () => marker.evaluate(el => el.getBoundingClientRect().top);
  const beforeInteractions = await position();
  await page.locator('#splitDivider').press('ArrowRight');
  assert(Math.abs(await position() - beforeInteractions) < 3, 'resize preserves the visible reply');
  await page.locator('#activityToggle').click();
  await page.locator('#activityToggle').click();
  assert.equal(await page.getAttribute('#activityToggle', 'aria-expanded'), 'true');
  assert(Math.abs(await position() - beforeInteractions) < 3, 'expanding activity preserves reading position');
  await page.evaluate(id => synthetic.emit(id, {append:{role:'assistant',text:'Split live reply'},activity:{active:['Page update 1'],recent:['Tool finished']},waiting:false}), ids[1]);
  await page.waitForFunction(() => document.querySelector('#newerCount').textContent.includes('1 newer'));
  assert(Math.abs(await position() - beforeInteractions) < 3, 'pending live reply preserves the split reading position');
  await page.locator('#loadNewer').evaluate(el => el.click());
  await page.getByText('Split live reply').waitFor();
  assert(Math.abs(await position() - beforeInteractions) < 3, 'live message does not pull a reader to the bottom');
  assert.equal(await page.inputValue('#composer textarea'), multilineDraft);
  assert.equal(await page.getByText('Earlier reply 21', {exact:true}).count(), 1);
  // Resize real wrapped text in both panes, keeping a specific paragraph near
  // the top, not merely the old scrollTop or the top of a giant article.
  await page.evaluate(() => {
    workspace.hidden = false;
    const text = 'A distinctive paragraph about a reader following a long explanation across changing pane widths. '.repeat(5);
    const chatFixture = document.createElement('article');
    chatFixture.id = 'rewrapChat';
    const workFixture = document.createElement('div');
    workFixture.id = 'rewrapWork';
    for (let i = 0; i < 40; i++) {
      for (const fixture of [chatFixture, workFixture]) {
        const p = document.createElement('p');
        p.textContent = `Paragraph ${i}: ${text}`;
        fixture.append(p);
      }
    }
    document.querySelector('main').append(chatFixture);
    document.querySelector('#document').append(workFixture);
    window.splitWrites = [];
    window.originalSplitSet = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (this === localStorage && key === 'companion.splitWidth') splitWrites.push(value);
      return originalSplitSet.call(this, key, value);
    };
  });
  const split = page.locator('#splitDivider');
  await split.press('End');
  const placeReaders = () => page.evaluate(() => {
    for (const [pane, fixture] of [[chatScroll, rewrapChat], [workspace, rewrapWork]]) {
      const marker = fixture.children[20];
      pane.scrollTop += marker.getBoundingClientRect().top - pane.getBoundingClientRect().top - 8;
    }
  });
  const readingPositions = () => page.evaluate(() => {
    const position = (pane, fixture) => ({
      top: fixture.children[20].getBoundingClientRect().top - pane.getBoundingClientRect().top,
      scroll: pane.scrollTop,
      contentHeight: fixture.getBoundingClientRect().height,
    });
    return { chat: position(chatScroll, rewrapChat), work: position(workspace, rewrapWork) };
  });
  await placeReaders();
  const wideReading = await readingPositions();
  await split.press('Home');
  const narrowReading = await readingPositions();
  await split.press('End');
  const wideAgain = await readingPositions();
  console.log('split rewrap reader positions', JSON.stringify({ wideReading, narrowReading, wideAgain }));
  for (const pane of ['chat', 'work']) {
    assert(Math.abs(narrowReading[pane].contentHeight - wideReading[pane].contentHeight) > 100, `${pane} fixture actually rewraps`);
    assert(Math.abs(narrowReading[pane].top - wideReading[pane].top) < 4, `${pane} reading marker survives narrowing chat`);
    assert(Math.abs(wideAgain[pane].top - wideReading[pane].top) < 4, `${pane} reading marker survives widening chat`);
  }
  await page.evaluate(() => { splitWrites.length = 0; });
  await split.press('End');
  await split.press('ArrowRight');
  assert.equal(await page.evaluate(() => splitWrites.length), 0, 'no-op keyboard resizing does not persist');
  await split.press('Home');
  await page.evaluate(() => { splitWrites.length = 0; });
  await split.press('Home');
  await split.press('ArrowLeft');
  assert.equal(await page.evaluate(() => splitWrites.length), 0, 'minimum-bound keyboard resizing does not persist');
  await page.evaluate(() => {
    Storage.prototype.setItem = originalSplitSet;
    rewrapChat.remove(); rewrapWork.remove();
    workspace.hidden = true;
  });
  await marker.evaluate(el => { chatScroll.scrollTop += el.getBoundingClientRect().top - chatScroll.getBoundingClientRect().top - 100; });
  // Exercise the combined stream path with real activity snapshots in the same
  // split pane: never suppress while reading, but coalesce at the bottom.
  const tracker = activity();
  tracker.start('tool-1', 'bash'); tracker.end('tool-1', false);
  const firstActivity = tracker.view();
  tracker.start('tool-2', 'bash'); tracker.end('tool-2', false);
  const secondActivity = tracker.view();
  const streaming = (text, state) => ({running:true, waiting:false, activity:state, draft:{role:'assistant', text}});
  await page.evaluate(() => {
    window.originalReplace = Element.prototype.replaceChildren;
    window.draftRenders = 0;
    Element.prototype.replaceChildren = function (...nodes) {
      if (this.id === 'draft') window.draftRenders++;
      return window.originalReplace.apply(this, nodes);
    };
  });
  await page.evaluate(([id, records]) => synthetic.emitMany(id, records),
    [ids[1], [streaming('reading one', firstActivity), streaming('reading two', firstActivity)]]);
  await page.waitForFunction(() => document.querySelector('#draft').textContent.includes('reading two'));
  assert.equal(await page.evaluate(() => draftRenders), 2, 'a reader away from the bottom sees every streamed draft');
  assert(Math.abs(await position() - beforeInteractions) < 3, 'streamed drafts preserve the split reading position');
  await page.evaluate(() => { chatScroll.scrollTop = chatScroll.scrollHeight; draftRenders = 0; });
  await page.evaluate(([id, records]) => synthetic.emitMany(id, records),
    [ids[1], [streaming('follow one', firstActivity), streaming('follow two', firstActivity)]]);
  await page.waitForFunction(() => document.querySelector('#draft').textContent.includes('follow two'));
  assert.equal(await page.evaluate(() => draftRenders), 1, 'following with unchanged recent coalesces drafts in split view');
  await page.evaluate(() => { draftRenders = 0; });
  await page.evaluate(([id, records]) => synthetic.emitMany(id, records),
    [ids[1], [streaming('recent one', firstActivity), streaming('recent two', secondActivity)]]);
  await page.waitForFunction(() => document.querySelector('#draft').textContent.includes('recent two'));
  assert.equal(await page.evaluate(() => draftRenders), 2, 'a recent activity change retains both renders');
  assert.deepEqual(await page.locator('#activityDetails li').allTextContents(), []);
  assert.equal(await page.locator('#activityDetails .activity-action').count(), 2);
  assert.equal(await page.inputValue('#composer textarea'), multilineDraft);
  await page.evaluate(() => { Element.prototype.replaceChildren = originalReplace; });
  await page.locator('#loadEarlier').evaluate(el => el.click());
  assert.equal(await page.locator('main article').count(), 121);
  assert.equal(await page.locator('#loadEarlier').isHidden(), true);
  assert.match(await page.locator('main article').first().innerText(), /Other session 0/);
  assert.equal(await page.getByText('Earlier reply 1', {exact:true}).count(), 1);
  await page.evaluate(id => { synthetic.histories[id].push({role:'assistant',text:'While away'}); location.hash = id; }, ids[0]);
  await page.locator('#loadNewer').waitFor();
  await page.locator('#loadNewer').evaluate(el => el.click());
  await page.getByText('While away').waitFor();
  assert.equal(await page.locator('main article').count(), 103);
  assert.equal(await page.inputValue('#composer textarea'), 'unsent draft');
  // A changed branch must be explicit and must not keep stale messages as current.
  await page.evaluate(() => transcript({ history: [{role:'user',text:'Replacement branch'}], waiting:false }));
  assert.equal(await page.locator('#historyNotice').count(), 1, 'history change notice belongs to visible chat');
  assert.equal(await page.locator('#historyNotice').isVisible(), true);
  assert.match(await page.locator('#historyNotice').innerText(), /history changed/i);
  await page.evaluate(() => { transcript({history:[{role:'user',text:'Replacement branch'}],waiting:false}); navigate(); });
  assert.equal(await page.locator('#historyNotice').isVisible(), true, 'notice persists through replay and navigation');
  await page.locator('#dismissHistoryNotice').click();
  assert.equal(await page.locator('#historyNotice').isHidden(), true);
  assert.equal(await page.locator('main article').count(), 1);
  assert.equal(await page.locator('main').innerText().then(s => s.includes('Concurrent append')), false);
  assert.equal(await page.inputValue('#composer textarea'), 'unsent draft');
  // Check the empty, exact-page and one-over-page boundaries.
  for (const length of [0, 50, 51]) {
    await page.evaluate(length => { transcript({history:[],waiting:false}); transcript({history:Array.from({length}, (_, i) => ({role:'user',text:'Boundary '+i})),waiting:false}); }, length);
    assert.equal(await page.locator('main article').count(), Math.min(length, 50));
    assert.equal(await page.locator('#loadEarlier').isHidden(), length <= 50);
    if (length) assert.match(await page.locator('main article').first().innerText(), new RegExp('Boundary ' + Math.max(0, length - 50) + '$', 'm'));
  }
  // A formerly empty replay is still an initial open, not an unbounded catch-up.
  await page.evaluate(() => { transcript({history:[],waiting:false}); transcript({history:synthetic.histories[active].slice(0, 2000),waiting:false}); });
  assert.equal(await page.locator('main article').count(), 50, 'empty replay then long snapshot stays bounded');
  assert.match(await page.locator('main article').first().innerText(), /Message 1950/);
  await page.evaluate(() => { window.keptArticle = document.querySelector('main article'); scrollTo(0, 250); });
  const heldTop = await page.locator('main article').first().evaluate(el => el.getBoundingClientRect().top);
  const gap = Array.from({length:1000}, (_, i) => ({role:'assistant',text:'Gap ' + i}));
  await page.evaluate(gap => transcript({history: views.get(active).lines.concat(gap),waiting:false}), gap);
  assert(await page.locator('main article').count() <= 100, 'large reconnect does not render unbounded gap');
  assert.equal(await page.evaluate(() => document.querySelector('main article') === window.keptArticle), true);
  assert(Math.abs((await page.locator('main article').first().evaluate(el => el.getBoundingClientRect().top)) - heldTop) < 3, 'reconnect retains reading anchor');
  assert.equal(await page.locator('#loadNewer').isVisible(), true);
  assert.match(await page.locator('main article').last().innerText(), /Gap 49/);
  assert.match(await page.locator('#newerCount').innerText(), /950 newer/);
  await page.locator('#loadNewer').evaluate(el => el.click());
  assert.match(await page.locator('main article').last().innerText(), /Gap 99/);
  assert.match(await page.locator('#newerCount').innerText(), /900 newer/);
  assert(await page.locator('main article').count() <= 150, 'explicit catch-up is paged');
  assert.equal(await page.evaluate(() => document.querySelector('main article') === window.keptArticle), true);
  await page.locator('#jumpLatest').evaluate(el => el.click());
  assert.equal(await page.locator('main article').count(), 50);
  assert.match(await page.locator('main article').last().innerText(), /Gap 999/);
  assert.equal(await page.locator('#loadEarlier').isVisible(), true);
  assert.equal(await page.locator('#loadNewer').isHidden(), true);
  // A reader away from the bottom keeps their existing context.
  await page.evaluate(() => scrollTo(0, 250));
  assert.equal(await page.evaluate(() => chatAtBottom()), false);
  await page.evaluate(id => synthetic.emitMany(id, Array.from({length:300}, (_, i) => ({append:{role:'assistant',text:'Live '+i},waiting:false}))), ids[0]);
  await page.waitForFunction(() => document.querySelector('#newerCount').textContent.includes('250 newer'));
  assert(await page.locator('main article').count() <= 100, 'live auto-render has a bounded budget');
  assert.equal(await page.locator('#loadNewer').isVisible(), true);
  await page.evaluate(() => transcript({draft:{role:'assistant',text:'Draft behind a gap'},waiting:false}));
  assert.equal(await page.locator('#draft').isHidden(), true, 'draft is not presented ahead of missing messages');
  assert.match(await page.locator('#newerCount').innerText(), /250 newer.*live response hidden/);
  await page.evaluate(() => { window.keptMain = document.querySelector('main'); synthetic.histories[active] = views.get(active).lines.slice(); });
  // A session change must reset both the disclosure state and the actual hidden property.
  await page.evaluate(() => transcript({ activity: { active: [], latest: 'Page updated', recent: ['Page updated'] } }));
  await page.locator('#activityToggle').click();
  assert.equal(await page.locator('#activityToggle').getAttribute('aria-expanded'), 'false');
  assert.equal(await page.locator('#activityDetails').evaluate(el => el.hidden), true);
  await page.evaluate(id => location.hash = id, ids[1]);
  await page.getByText('Earlier reply 119', {exact:false}).waitFor();
  assert.equal(await page.locator('#activityToggle').getAttribute('aria-expanded'), 'true');
  assert.equal(await page.locator('#activityDetails').evaluate(el => el.hidden), false);
  await page.evaluate(id => location.hash = id, ids[0]);
  await page.waitForFunction(() => active === '11111111-1111-4111-8111-111111111111' && loaded);
  assert.equal(await page.evaluate(() => document.querySelector('main') === window.keptMain), true, 'session restore reuses loaded nodes');
  assert.match(await page.locator('#newerCount').innerText(), /250 newer/);
  await page.locator('#jumpLatest').evaluate(el => el.click());
  assert.match(await page.locator('main article').last().innerText(), /Live 299/);
  await page.locator('#loadEarlier').evaluate(el => el.click());
  assert.match(await page.locator('main article').first().innerText(), /Live 200/);
  assert.equal(await page.inputValue('#composer textarea'), 'unsent draft');
  // Exercise an actual fresh stream: an empty snapshot followed by restored history.
  const fresh = await context.newPage();
  await fresh.goto('http://probe.invalid/', {waitUntil:'load'});
  await fresh.evaluate(id => { location.hash = id; }, ids[0]);
  await fresh.waitForFunction(() => loaded && views.get(active)?.lines?.length === 0);
  await fresh.evaluate(([id, lines]) => synthetic.emit(id, {history:lines, waiting:false}), [ids[0], history]);
  await fresh.waitForFunction(() => views.get(active)?.lines?.length === 2000);
  assert.equal(await fresh.locator('main article').count(), 50, 'fresh empty snapshot followed by full catch-up remains bounded');
  assert.match(await fresh.locator('main article').first().innerText(), /Message 1950/);
  await fresh.locator('#loadEarlier').evaluate(el => el.click());
  assert.equal(await fresh.locator('main article').count(), 100, 'earlier catch-up remains accessible');
  await fresh.close();
  assert.deepEqual(errors, []);
  console.log('PASS synthetic 2k transcript: bounded rendering, old map index, pagination anchor, append, replay, drafts and session isolation');
  // A full window with an existing backlog must not roll when the reader returns to the bottom.
  const backlog = await context.newPage();
  await backlog.goto('http://probe.invalid/', {waitUntil:'load'});
  await backlog.evaluate(id => { synthetic.histories[id] = Array.from({length:100}, (_, i) => ({role:'user',text:'Backlog baseline '+i})); location.hash = id; }, ids[0]);
  await backlog.waitForFunction(() => document.querySelectorAll('main article').length === 50);
  await backlog.evaluate(() => {
    chatBottom();
    for (let i=0; i<50; i++) transcript({append:{role:'assistant',text:'Backlog fill '+i},waiting:false});
    scrollTo(0, 200);
    window.backlogFirst = document.querySelector('main article');
    transcript({history:views.get(active).lines.concat(Array.from({length:10}, (_, i) => ({role:'assistant',text:'Backlog gap '+i}))),waiting:false});
  });
  assert.equal(await backlog.locator('main article').count(), 100);
  assert.equal(await backlog.evaluate(() => document.querySelector('main article') === backlogFirst), true);
  assert.match(await backlog.locator('#newerCount').innerText(), /10 newer/);
  await backlog.evaluate(() => { chatBottom(); transcript({append:{role:'assistant',text:'Backlog final'},waiting:false}); });
  assert.equal(await backlog.evaluate(() => document.querySelector('main article') === backlogFirst), true, 'existing backlog prevents rolling even at bottom');
  assert.match(await backlog.locator('#newerCount').innerText(), /11 newer/);
  // Observe the status region during real streamed drafts: unchanged text must not
  // trigger mutations, but changes to the draft state and pending count must.
  await backlog.evaluate(() => {
    window.statusChanges = [];
    window.statusObserver = new MutationObserver(() => statusChanges.push(document.querySelector('#newerCount').textContent));
    statusObserver.observe(document.querySelector('#newerCount'), {childList:true, characterData:true, subtree:true});
  });
  await backlog.evaluate(id => synthetic.emit(id, {draft:{role:'assistant',text:'First streamed draft'},waiting:false}), ids[0]);
  await backlog.waitForFunction(() => document.querySelector('#draft').textContent.includes('First streamed draft'));
  assert.match(await backlog.locator('#newerCount').innerText(), /11 newer.*live response hidden/);
  assert.equal(await backlog.evaluate(() => statusChanges.length), 1, 'draft visibility change updates status');
  await backlog.evaluate(id => synthetic.emit(id, {draft:{role:'assistant',text:'Second streamed draft'},waiting:false}), ids[0]);
  await backlog.waitForFunction(() => document.querySelector('#draft').textContent.includes('Second streamed draft'));
  assert.equal(await backlog.evaluate(() => statusChanges.length), 1, 'unchanged status is not rewritten during streaming');
  await backlog.evaluate(id => synthetic.emit(id, {append:{role:'assistant',text:'Next pending'},waiting:false}), ids[0]);
  await backlog.waitForFunction(() => document.querySelector('#newerCount').textContent.includes('12 newer'));
  assert.equal(await backlog.evaluate(() => statusChanges.length), 2, 'changed pending count updates status');
  await backlog.locator('#jumpLatest').evaluate(el => el.click());
  assert.equal(await backlog.locator('#newerCount').textContent(), '');
  assert.equal(await backlog.evaluate(() => statusChanges.length), 3, 'catch-up clears status');
  await backlog.close();
  // Verify prepend correction independently of native anchoring in both layouts,
  // while the earlier checks also cover coexistence with native anchoring.
  for (const split of [false, true]) {
    const prepend = await context.newPage();
    if (split) await prepend.setViewportSize({width:1280,height:700});
    await prepend.goto('http://probe.invalid/', {waitUntil:'load'});
    await prepend.evaluate(id => {
      document.documentElement.style.overflowAnchor = 'none';
      chatScroll.style.overflowAnchor = 'none';
      synthetic.histories[id] = Array.from({length:120}, (_, i) => ({role:'user',text:'Prepend baseline '+i}));
      location.hash = id;
    }, ids[0]);
    await prepend.waitForFunction(() => document.querySelectorAll('main article').length === 50);
    await prepend.evaluate(split => {
      if (split) { artifactOpen = true; workarea.classList.add('split'); chatScroll.scrollTop = 180; }
      else scrollTo(0, 300);
    }, split);
    const top = await prepend.locator('main article').first().evaluate(el => el.getBoundingClientRect().top);
    await prepend.locator('#loadEarlier').evaluate(el => el.click());
    assert.equal(await prepend.locator('main article').count(), 100);
    assert(Math.abs(await prepend.locator('main article').nth(50).evaluate(el => el.getBoundingClientRect().top) - top) < 3, `prepend correction without native anchoring (split=${split})`);
    await prepend.close();
  }
  console.log('PASS explicit backlog, status mutations and prepend without native anchoring');
  // A live follower must keep seeing final messages, without unbounded DOM growth.
  const live = await context.newPage();
  await live.goto('http://probe.invalid/', {waitUntil:'load'});
  await live.evaluate(id => { synthetic.histories[id] = Array.from({length:50}, (_, i) => ({role:'user',text:'Live baseline '+i})); location.hash = id; }, ids[0]);
  await live.waitForFunction(() => document.querySelectorAll('main article').length === 50);
  await live.evaluate(([id, state]) => {
    chatBottom();
    window.renderedDrafts = [];
    const original = Element.prototype.replaceChildren;
    Element.prototype.replaceChildren = function (...nodes) {
      if (this.id === 'draft' && nodes.length) renderedDrafts.push(nodes.map(node => node.textContent).join('').trim());
      return original.apply(this, nodes);
    };
    const common = {running:true, waiting:false, activity:state};
    const appends = Array.from({length:200}, (_, i) => ({...common, append:{role:'assistant',text:'Following live '+i}}));
    const drafts = [1, 2, 3].map(i => ({...common, draft:{role:'assistant',text:'Following draft '+i}}));
    synthetic.emitMany(id, [...appends, ...drafts, {...common, append:{role:'assistant',text:'Final after draft'}}]);
  }, [ids[0], firstActivity]);
  await live.getByText('Final after draft', {exact:true}).waitFor();
  assert.deepEqual(await live.evaluate(() => renderedDrafts), ['Following draft 3'], 'burst optimization survives rolling live history');
  assert(await live.locator('main article').count() <= 100, 'following does not grow the DOM without bound');
  assert.match(await live.locator('main article').last().innerText(), /Final after draft/, 'live final remains visible');
  assert.equal(await live.locator('#loadNewer').isHidden(), true);
  assert.equal(await live.locator('#loadEarlier').isVisible(), true);
  assert.equal(await live.locator('#rollingNotice').isVisible(), true);
  await live.locator('#loadEarlier').evaluate(el => el.click());
  assert.equal(await live.locator('main article').count(), 150, 'rolled-away messages are available in order');
  assert.match(await live.locator('main article').first().innerText(), /Following live 51/);
  await live.evaluate(() => { chatBottom(); transcript({draft:{role:'assistant',text:'Draft after loading history'},waiting:false}); });
  assert.equal(await live.locator('#draft').isVisible(), true, 'draft remains visible after paging');
  await live.evaluate(() => transcript({append:{role:'assistant',text:'After manually loading history'},waiting:false}));
  assert.equal(await live.locator('main article').count(), 150, 'explicitly expanded capacity remains 150');
  assert.match(await live.locator('main article').first().innerText(), /Following live 52/);
  assert.match(await live.locator('main article').last().innerText(), /After manually loading history/);
  assert.equal(await live.locator('#loadNewer').isHidden(), true);
  await live.locator('#loadEarlier').evaluate(el => el.click());
  assert.match(await live.locator('main article').first().innerText(), /Following live 2/);
  await live.evaluate(() => {
    chatBottom();
    const last = document.querySelector('main article:last-child');
    const range = document.createRange(); range.selectNodeContents(last);
    getSelection().removeAllRanges(); getSelection().addRange(range);
    window.firstBeforeSelection = document.querySelector('main article');
    transcript({append:{role:'assistant',text:'During selection'},waiting:false});
  });
  assert.equal(await live.evaluate(() => document.querySelector('main article') === window.firstBeforeSelection), true, 'selection blocks eviction');
  assert.match(await live.locator('#newerCount').innerText(), /1 newer/);
  await live.evaluate(() => getSelection().removeAllRanges());
  await live.locator('#loadNewer').evaluate(el => el.click());
  await live.evaluate(() => { chatBottom(); viewer.showModal(); window.firstBeforeViewer = document.querySelector('main article'); transcript({append:{role:'assistant',text:'During viewer'},waiting:false}); });
  assert.equal(await live.evaluate(() => document.querySelector('main article') === window.firstBeforeViewer && viewer.open), true, 'open viewer blocks eviction');
  assert.match(await live.locator('#newerCount').innerText(), /1 newer/);
  await live.evaluate(() => viewer.close());
  await live.close();
  console.log('PASS bounded live following, streamed draft and final response');
  // Reconnect with a small delta must not turn a full live window into a backlog.
  const rejoining = await context.newPage();
  await rejoining.goto('http://probe.invalid/', {waitUntil:'load'});
  await rejoining.evaluate(id => { synthetic.histories[id] = Array.from({length:100}, (_, i) => ({role:'user',text:'Reconnect baseline '+i})); location.hash = id; }, ids[0]);
  await rejoining.waitForFunction(() => document.querySelectorAll('main article').length === 50);
  await rejoining.evaluate(() => { chatBottom(); for (let i=0; i<50; i++) transcript({append:{role:'assistant',text:'Before reconnect '+i},waiting:false}); synthetic.histories[active] = views.get(active).lines.concat({role:'assistant',text:'Missed during reconnect'}); synthetic.close(active); });
  await rejoining.getByText('Missed during reconnect').waitFor({timeout:7000});
  assert.equal(await rejoining.locator('main article').count(), 100);
  assert.equal(await rejoining.locator('#loadNewer').isHidden(), true);
  await rejoining.evaluate(() => transcript({draft:{role:'assistant',text:'Draft after reconnect'},waiting:false}));
  assert.equal(await rejoining.locator('#draft').isVisible(), true);
  await rejoining.evaluate(() => transcript({append:{role:'assistant',text:'Final after reconnect'},waiting:false}));
  assert.match(await rejoining.locator('main article').last().innerText(), /Final after reconnect/);
  await rejoining.locator('#loadEarlier').evaluate(el => el.click());
  assert.equal(await rejoining.locator('main article').count(), 150);
  await rejoining.evaluate(() => { chatBottom(); synthetic.histories[active] = views.get(active).lines.concat(...Array.from({length:3}, (_, i) => ({role:'assistant',text:'Missed expanded reconnect '+i}))); synthetic.close(active); });
  await rejoining.getByText('Missed expanded reconnect 2').waitFor({timeout:7000});
  for (let i=0; i<3; i++) assert.equal(await rejoining.getByText('Missed expanded reconnect '+i).count(), 1);
  assert.equal(await rejoining.locator('main article').count(), 150, 'expanded capacity survives reconnect');
  await rejoining.evaluate(id => synthetic.emit(id, {append:{role:'assistant',text:'Concurrent after reconnect'},waiting:false}), ids[0]);
  await rejoining.getByText('Concurrent after reconnect').waitFor();
  assert.equal(await rejoining.getByText('Concurrent after reconnect').count(), 1);
  assert.equal(await rejoining.locator('main article').count(), 150);
  await rejoining.evaluate(() => { window.beforeLargeGap = document.querySelector('main article'); const more = Array.from({length:1000}, (_, i) => ({role:'assistant',text:'Large bottom gap '+i})); transcript({history:views.get(active).lines.concat(more),draft:{role:'assistant',text:'Gap draft'},waiting:false}); });
  assert.equal(await rejoining.locator('main article').count(), 150, 'large reconnect stays bounded even at bottom');
  assert.equal(await rejoining.evaluate(() => document.querySelector('main article') === window.beforeLargeGap), true);
  assert.match(await rejoining.locator('#newerCount').innerText(), /1000 newer/);
  assert.equal(await rejoining.locator('#draft').isHidden(), true);
  await rejoining.close();
  // Catch up with Load newer, then continue following at the expanded capacity.
  const newer = await context.newPage();
  await newer.goto('http://probe.invalid/', {waitUntil:'load'});
  await newer.evaluate(id => { synthetic.histories[id] = Array.from({length:200}, (_, i) => ({role:'user',text:'Newer baseline '+i})); location.hash = id; }, ids[0]);
  await newer.waitForFunction(() => document.querySelectorAll('main article').length === 50);
  await newer.evaluate(() => { scrollTo(0, 200); const gap = Array.from({length:100}, (_, i) => ({role:'assistant',text:'Newer gap '+i})); transcript({history:views.get(active).lines.concat(gap),waiting:false}); });
  assert.match(await newer.locator('#newerCount').innerText(), /50 newer/);
  await newer.evaluate(() => chatBottom());
  await newer.locator('#loadNewer').evaluate(el => el.click());
  assert.equal(await newer.locator('main article').count(), 150);
  await newer.evaluate(() => transcript({draft:{role:'assistant',text:'Draft after newer'},waiting:false}));
  assert.equal(await newer.locator('#draft').isVisible(), true);
  await newer.evaluate(() => transcript({append:{role:'assistant',text:'Final after newer'},waiting:false}));
  assert.equal(await newer.locator('main article').count(), 150);
  assert.match(await newer.locator('main article').last().innerText(), /Final after newer/);
  assert.equal(await newer.locator('#loadNewer').isHidden(), true);
  await newer.close();
  // Never evict an article that is still visible, even at the bottom.
  const visible = await context.newPage();
  await visible.goto('http://probe.invalid/', {waitUntil:'load'});
  await visible.evaluate(id => { synthetic.histories[id] = Array.from({length:50}, (_, i) => ({role:'user',text:'Visible baseline '+i})); location.hash = id; }, ids[0]);
  await visible.waitForFunction(() => document.querySelectorAll('main article').length === 50);
  await visible.evaluate(() => {
    chatBottom(); for(let i=0; i<50; i++) transcript({append:{role:'assistant',text:'Visible append '+i},waiting:false});
    const [first, ...rest] = document.querySelectorAll('main article');
    first.style.height = '4000px';
    for (const el of rest) Object.assign(el.style, {height:'1px', padding:'0', margin:'0', border:'0', overflow:'hidden'});
    chatBottom(); window.visibleFirst = first;
  });
  assert.equal(await visible.evaluate(() => chatAtBottom() && visibleFirst.getBoundingClientRect().bottom > document.querySelector('header').getBoundingClientRect().bottom), true);
  await visible.evaluate(() => transcript({append:{role:'assistant',text:'Must wait'},waiting:false}));
  assert.equal(await visible.evaluate(() => document.querySelector('main article') === visibleFirst), true);
  assert.match(await visible.locator('#newerCount').innerText(), /1 newer/);
  await visible.close();
  // Delayed media above a prepended reading anchor, with and without native anchoring.
  for (const split of [false, true]) for (const nativeAnchor of [false, true]) for (const moved of [false, true]) {
    const media = await context.newPage();
    if (split) await media.setViewportSize({width:1280,height:700});
    await media.goto('http://probe.invalid/', {waitUntil:'load'});
    await media.evaluate(({id, nativeAnchor, split}) => {
      const lines = Array.from({length:100}, (_, i) => ({role:'user',text:'Media test '+i}));
      lines[48] = {role:'assistant',text:'```mermaid\ngraph TD; A-->B;\n```'};
      lines[49] = {role:'user',image:'33333333-3333-4333-8333-333333333333',text:'Delayed photo'};
      synthetic.histories[id] = lines;
      const original = window.fetch;
      window.fetch = (url, options) => {
        if (String(url).startsWith('/artifact/')) return Promise.resolve(Response.json({revision:null,current:null,revisions:[],text:'# Test page'}));
        if (!String(url).startsWith('/image/')) return original(url, options);
        return new Promise(resolve => { window.releasePhoto = async () => {
          const canvas = document.createElement('canvas'); canvas.width = 400; canvas.height = 500;
          const blob = await new Promise(done => canvas.toBlob(done, 'image/png'));
          resolve(new Response(blob, {status:200, headers:{'Content-Type':'image/png'}}));
        }; });
      };
      if (!nativeAnchor) { document.documentElement.style.overflowAnchor = 'none'; document.querySelector('#chatScroll').style.overflowAnchor = 'none'; }
      location.hash = id + (split ? '/page' : '');
    }, {id:ids[0], nativeAnchor, split});
    await media.waitForFunction(() => document.querySelectorAll('main article').length === 50);
    if (split) await media.waitForFunction(() => !document.querySelector('#workspace').hidden && splitView());
    await media.evaluate(split => { if (split) document.querySelector('#chatScroll').scrollTop = 100; else scrollTo(0, 100); }, split);
    const originalTop = await media.locator('main article').first().evaluate(el => el.getBoundingClientRect().top);
    await media.locator('#loadEarlier').evaluate(el => el.click());
    // Simulate a media request begun while the prepended content was visible.
    await media.evaluate(() => {
      const photo = document.querySelector('main .photo');
      if (!window.releasePhoto) { observer.unobserve(photo); loadImage(photo); }
      document.querySelector('main iframe.diagram').loading = 'eager';
    });
    await media.waitForFunction(() => typeof window.releasePhoto === 'function');
    await media.waitForTimeout(200);
    assert(Math.abs((await media.locator('main article').nth(50).evaluate(el => el.getBoundingClientRect().top)) - originalTop) < 3, 'media prepend retains original anchor');
    if (moved) await media.evaluate(() => scrollChat(chatTop() + 500));
    const stableTop = await media.evaluate(() => {
      const top = splitView() ? chatScroll.getBoundingClientRect().top : document.querySelector('header').getBoundingClientRect().bottom;
      window.mediaReadingAnchor = [...document.querySelectorAll('main article')].find(el => el.getBoundingClientRect().bottom > top + 2);
      return window.mediaReadingAnchor.getBoundingClientRect().top;
    });
    const settledTop = () => media.evaluate(() => window.mediaReadingAnchor.getBoundingClientRect().top);
    await media.evaluate(() => window.releasePhoto());
    await media.locator('main article .photo img').waitFor();
    await media.waitForTimeout(100);
    assert(Math.abs((await settledTop()) - stableTop) < 3, `photo settle preserves anchor (split=${split}, native=${nativeAnchor}, moved=${moved})`);
    await media.locator('iframe.diagram').evaluate(el => el.contentWindow.postMessage('settle', '*'));
    await media.waitForFunction(() => document.querySelector('iframe.diagram')?.height === '604');
    await media.waitForTimeout(100);
    assert(Math.abs((await settledTop()) - stableTop) < 3, `diagram settle preserves anchor (split=${split}, native=${nativeAnchor}, moved=${moved})`);
    await media.close();
  }
  console.log('PASS delayed photo and Mermaid prepend anchors in both layouts, with and without native scroll anchoring');
  // A real Chrome selection must survive a whole-Page update before the composer opens.
  const reader = await context.newPage();
  await reader.setViewportSize({width:1280,height:700});
  await reader.goto('http://probe.invalid/', {waitUntil:'load'});
  const oldRevision = 'c'.repeat(40), newRevision = 'd'.repeat(40);
  await reader.evaluate(({ids, oldRevision, newRevision}) => {
    const quote = 'This exact sentence is the evidence.';
    const oldText = '# Evidence\n\n' + Array.from({length:30}, (_, i) => 'Paragraph ' + i + ' with filler text.').join('\n\n') + '\n\n' + quote + '\n\nEnd.';
    synthetic.docs = {
      [ids[0]]: {revision:oldRevision, current:oldRevision, revisions:[{id:oldRevision,summary:'Original'}], text:oldText},
      [ids[1]]: {revision:newRevision, current:newRevision, revisions:[{id:newRevision,summary:'Other'}], text:'# Other session'},
    };
    synthetic.sent = [];
    const original = window.fetch;
    window.fetch = (url, options) => {
      const path = String(url);
      if (path.startsWith('/artifact/')) {
        const [, , id, rev] = path.split('/');
        const doc = synthetic.docs[id];
        return Promise.resolve(Response.json(rev === oldRevision ? {...doc,revision:oldRevision,text:oldText} : doc));
      }
      if (path.startsWith('/send/')) { synthetic.sent.push({path,body:options.body}); return Promise.resolve(new Response('Submitted')); }
      return original(url, options);
    };
    synthetic.histories[ids[0]] = [{role:'user', text:'Reader chat history'}];
    synthetic.histories[ids[1]] = [{role:'user', text:'Other chat history'}];
    location.hash = ids[0] + '/page';
  }, {ids,oldRevision,newRevision});
  await reader.getByText('This exact sentence is the evidence.', {exact:true}).waitFor();
  await reader.fill('#composer textarea', 'Existing chat draft');
  await reader.evaluate(() => {
    const p = [...document.querySelectorAll('#document p')].find(p => p.textContent === 'This exact sentence is the evidence.');
    p.scrollIntoView({block:'center'});
    const range = document.createRange(); range.selectNodeContents(p);
    const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
  });
  await reader.waitForFunction(() => document.querySelector('#commentPage').textContent === 'Quote selection');
  const quoteTop = await reader.getByText('This exact sentence is the evidence.', {exact:true}).evaluate(el => el.getBoundingClientRect().top);
  await reader.evaluate(({id,newRevision,oldRevision}) => {
    const doc = synthetic.docs[id];
    synthetic.docs[id] = {revision:newRevision,current:newRevision,revisions:[{id:newRevision,summary:'New'},{id:oldRevision,summary:'Original'}],text:'# Updated heading\n\nExtra material above.\n\n' + doc.text};
    synthetic.emit(id, {artifactChanged:'page',waiting:false});
  }, {id:ids[0],newRevision,oldRevision});
  await reader.waitForFunction(() => document.querySelector('#edition').textContent.includes('New revision available'));
  assert.equal(await reader.evaluate(() => getSelection().toString()), 'This exact sentence is the evidence.', 'remote update preserves browser selection');
  assert(Math.abs((await reader.getByText('This exact sentence is the evidence.', {exact:true}).evaluate(el => el.getBoundingClientRect().top)) - quoteTop) < 3, 'remote update preserves reading position');
  await reader.locator('#commentPage').click();
  assert.equal(await reader.locator('#commentQuote').textContent(), 'This exact sentence is the evidence.');
  assert.match(await reader.locator('#commentTarget').textContent(), /ccccccc.*Earlier revision/);
  await reader.fill('#commentBody', 'Why this evidence?');
  // Chrome makes the Page inert while the modal is open. Close it without a
  // pointer action, then select the Page before the asynchronous close event.
  assert.equal(await reader.locator('#commentDialog').evaluate(el => el.open), true);
  await reader.evaluate(async () => {
    // paint itself also guards selection; observe the release attempt so this
    // specifically tests releaseDeferredPage's selection guard.
    const originalPaint = paint;
    window.closePaints = 0;
    paint = (...args) => { window.closePaints++; return originalPaint(...args); };
    const closed = new Promise(resolve => commentDialog.addEventListener('close', () => {
      window.closeSelection = getSelection().toString();
      resolve();
    }, {capture:true, once:true}));
    commentDialog.close();
    const p = [...document.querySelectorAll('#document p')].find(p => p.textContent === 'This exact sentence is the evidence.');
    const range = document.createRange(); range.selectNodeContents(p);
    getSelection().removeAllRanges(); getSelection().addRange(range);
    await closed;
    paint = originalPaint;
  });
  assert.equal(await reader.evaluate(() => closeSelection), 'This exact sentence is the evidence.', 'selection exists when close handler runs');
  assert.equal(await reader.evaluate(() => closePaints), 0, 'close does not attempt to release while selected');
  assert.equal(await reader.evaluate(() => getSelection().toString()), 'This exact sentence is the evidence.', 'selection remains after dialog closes');
  assert.equal(await reader.getByText('Updated heading', {exact:true}).count(), 0, 'closing dialog alone does not release while selected');
  assert.match(await reader.locator('#edition').textContent(), /New revision available/);
  await reader.evaluate(() => getSelection().removeAllRanges());
  await reader.getByText('Updated heading', {exact:true}).waitFor();
  await reader.evaluate(id => location.hash = id + '/page', ids[1]);
  await reader.getByText('Other session', {exact:true}).waitFor();
  await reader.locator('#commentPage').click();
  await reader.fill('#commentBody', 'Other session draft');
  await reader.locator('#closeComment').click();
  await reader.evaluate(id => location.hash = id + '/page', ids[0]);
  await reader.getByText('Updated heading', {exact:true}).waitFor();
  assert.equal(await reader.inputValue('#composer textarea'), 'Existing chat draft');
  assert.equal(await reader.locator('main').getByText('Reader chat history').count(), 1);
  await reader.locator('#commentPage').click();
  assert.equal(await reader.inputValue('#commentBody'), 'Why this evidence?');
  assert.equal(await reader.locator('#commentQuote').textContent(), 'This exact sentence is the evidence.');
  await reader.locator('#sendComment').click();
  await reader.waitForFunction(() => synthetic.sent.length === 1);
  assert.deepEqual(await reader.evaluate(() => synthetic.sent), [{path:'/send/' + ids[0],body:'[Page feedback · revision ' + 'c'.repeat(40) + ']\n\nQuoted Page text (reference only):\n> This exact sentence is the evidence.\n\nMy feedback:\nWhy this evidence?'}]);
  // Polls obey the same deferral, and clearing the selection releases the newest of multiple updates.
  await reader.locator('#commentDialog').waitFor({state:'hidden'});
  await reader.evaluate(() => {
    const p = [...document.querySelectorAll('#document p')].find(p => p.textContent === 'This exact sentence is the evidence.');
    const range = document.createRange(); range.selectNodeContents(p);
    getSelection().removeAllRanges(); getSelection().addRange(range);
  });
  await reader.waitForFunction(() => document.querySelector('#commentPage').textContent === 'Quote selection');
  await reader.evaluate(async id => {
    const doc = synthetic.docs[id];
    const e = 'e'.repeat(40), f = 'f'.repeat(40);
    synthetic.docs[id] = {...doc, revision:e, current:e, revisions:[{id:e,summary:'First'},...doc.revisions], text:'# First poll update'};
    await refresh('');
    synthetic.docs[id] = {...doc, revision:f, current:f, revisions:[{id:f,summary:'Newest'},...synthetic.docs[id].revisions], text:'# Newest poll update'};
    await refresh('');
  }, ids[0]);
  assert.equal(await reader.evaluate(() => getSelection().toString()), 'This exact sentence is the evidence.');
  assert.equal(await reader.getByText('Newest poll update', {exact:true}).count(), 0);
  await reader.evaluate(() => getSelection().removeAllRanges());
  await reader.getByText('Newest poll update', {exact:true}).waitFor();
  assert.match(await reader.locator('#edition').textContent(), /Current/);
  // A composer opened without a selection also holds its displayed revision.
  await reader.locator('#commentPage').click();
  await reader.fill('#commentBody', 'Draft while reading latest');
  await reader.evaluate(async id => {
    const doc = synthetic.docs[id], revision = '1'.repeat(40);
    synthetic.docs[id] = {...doc,revision,current:revision,revisions:[{id:revision,summary:'Later'},...doc.revisions],text:'# Update during composer'};
    await refresh('');
  }, ids[0]);
  assert.equal(await reader.getByText('Newest poll update', {exact:true}).count(), 1);
  assert.match(await reader.locator('#commentTarget').textContent(), /fffffff.*Earlier revision/);
  await reader.locator('#closeComment').click();
  await reader.getByText('Update during composer', {exact:true}).waitFor();
  // Latest must also override a deferred update on the existing live-page hash.
  await reader.evaluate(() => {
    const heading = [...document.querySelectorAll('#document h1')].find(el => el.textContent === 'Update during composer');
    const range = document.createRange(); range.selectNodeContents(heading);
    getSelection().removeAllRanges(); getSelection().addRange(range);
  });
  assert.equal(await reader.evaluate(() => getSelection().toString()), 'Update during composer');
  await reader.evaluate(async id => {
    const doc = synthetic.docs[id], revision = '2'.repeat(40);
    synthetic.docs[id] = {...doc,revision,current:revision,revisions:[{id:revision,summary:'Latest'},...doc.revisions],text:'# Latest live update'};
    await refresh('');
  }, ids[0]);
  assert.equal(await reader.evaluate(() => location.hash), '#' + ids[0] + '/page');
  assert.match(await reader.locator('#edition').textContent(), /New revision available/);
  assert.equal(await reader.getByText('Latest live update', {exact:true}).count(), 0);
  // A DOM click avoids pointer focus clearing the selection before the handler.
  await reader.locator('#latest').evaluate(el => {
    el.addEventListener('click', () => {
      window.latestClickState = {selection:getSelection().toString(), hash:location.hash, edition:document.querySelector('#edition').textContent};
    }, {capture:true, once:true});
    el.click();
  });
  assert.deepEqual(await reader.evaluate(() => latestClickState), {
    selection:'Update during composer', hash:'#' + ids[0] + '/page', edition:'New revision available · viewing earlier version',
  }, 'Latest handler receives a live selection on the same hash');
  await reader.getByText('Latest live update', {exact:true}).waitFor();
  assert.match(await reader.locator('#edition').textContent(), /Current/);
  assert.equal(await reader.evaluate(() => getSelection().toString()), '');
  // An explicit historical navigation and Latest override any live-page deferral.
  await reader.evaluate(({id,oldRevision}) => location.hash = id + '/page/' + oldRevision, {id:ids[0],oldRevision});
  await reader.getByText('Evidence', {exact:true}).waitFor();
  assert.match(await reader.locator('#edition').textContent(), /Earlier version/);
  await reader.locator('#latest').click();
  await reader.getByText('Latest live update', {exact:true}).waitFor();
  await reader.locator('#commentPage').click();
  assert.equal(await reader.inputValue('#commentBody'), 'Draft while reading latest');
  assert.match(await reader.locator('#commentTarget').textContent(), /fffffff.*Earlier revision/);
  await reader.locator('#closeComment').click();
  await reader.evaluate(id => location.hash = id + '/page', ids[1]);
  await reader.getByText('Other session', {exact:true}).waitFor();
  await reader.locator('#commentPage').click();
  assert.equal(await reader.inputValue('#commentBody'), 'Other session draft');
  await reader.close();
  const mobileReader = await context.newPage({viewport:{width:375,height:700}});
  await mobileReader.goto('http://probe.invalid/', {waitUntil:'load'});
  await mobileReader.evaluate(({id,oldRevision,newRevision}) => {
    const text = '# Evidence\n\n' + Array.from({length:30}, (_, i) => 'Filler paragraph ' + i).join('\n\n') + '\n\nA mobile evidence sentence.';
    synthetic.doc = {revision:oldRevision,current:oldRevision,revisions:[{id:oldRevision,summary:'Original'}],text};
    synthetic.histories[id] = [];
    const original = window.fetch;
    window.fetch = (url, options) => String(url).startsWith('/artifact/') ? Promise.resolve(Response.json(synthetic.doc)) : original(url, options);
    synthetic.update = () => {
      synthetic.doc = {revision:newRevision,current:newRevision,revisions:[{id:newRevision,summary:'Updated'},{id:oldRevision,summary:'Original'}],text:'# Added above\n\n' + text};
      synthetic.emit(id,{artifactChanged:'page',waiting:false});
    };
    location.hash = id + '/page';
  }, {id:ids[0],oldRevision,newRevision});
  await mobileReader.getByText('A mobile evidence sentence.', {exact:true}).waitFor();
  await mobileReader.evaluate(() => {
    const p = [...document.querySelectorAll('#document p')].find(p => p.textContent === 'A mobile evidence sentence.');
    p.scrollIntoView({block:'center'});
    const range = document.createRange(); range.selectNodeContents(p);
    getSelection().removeAllRanges(); getSelection().addRange(range);
  });
  await mobileReader.waitForFunction(() => document.querySelector('#commentPage').textContent === 'Quote selection');
  const mobileTop = await mobileReader.getByText('A mobile evidence sentence.', {exact:true}).evaluate(el => el.getBoundingClientRect().top);
  await mobileReader.evaluate(() => synthetic.update());
  await mobileReader.waitForFunction(() => document.querySelector('#edition').textContent.includes('New revision available'));
  assert.equal(await mobileReader.evaluate(() => getSelection().toString()), 'A mobile evidence sentence.');
  assert(Math.abs((await mobileReader.getByText('A mobile evidence sentence.', {exact:true}).evaluate(el => el.getBoundingClientRect().top)) - mobileTop) < 3, 'mobile update preserves reading position');
  await mobileReader.locator('#commentPage').click();
  assert.equal(await mobileReader.locator('#commentQuote').textContent(), 'A mobile evidence sentence.');
  assert.match(await mobileReader.locator('#commentTarget').textContent(), /ccccccc.*Earlier revision/);
  await mobileReader.close();
  console.log('PASS selected Page quote survives a remote revision and remains pinned across session navigation and mobile layout');
  // Desktop roster stays put across status updates and preserves each session's place.
  const rail = await context.newPage();
  await rail.setViewportSize({width:1280,height:700});
  await rail.goto('http://probe.invalid/');
  await rail.evaluate(ids => {
    const original = window.fetch;
    window.fetch = (url, options) => String(url).startsWith('/artifact/')
      ? Promise.resolve(Response.json({revision:null,current:null,revisions:[],text:'# Long page\n\n' + Array.from({length:100}, (_, i) => 'Paragraph '+i+' content').join('\n\n')}))
      : String(url).startsWith('/map/') ? Promise.resolve(Response.json({revision:null,current:null,revisions:[],panels:[]})) : original(url, options);
    synthetic.histories[ids[0]] = Array.from({length:100}, (_, i) => ({role:'user', text:'Message '+i}));
    location.hash = ids[0] + '/page';
  }, ids);
  await rail.waitForFunction(() => document.querySelector('#workspace').scrollHeight > document.querySelector('#workspace').clientHeight);
  await rail.locator('#sessionRail [data-id]').first().waitFor();
  await rail.fill('#composer textarea', 'Local draft');
  await rail.waitForFunction(id => document.querySelector('#sessionRail [data-id="'+id+'"]').textContent.includes('Draft'), ids[0]);
  await rail.evaluate(() => { window.draftLabel = document.querySelector('#railRows small').firstChild; });
  await rail.fill('#composer textarea', 'Local draft continued');
  assert(await rail.evaluate(() => draftLabel.isConnected), 'continuing a draft leaves unchanged roster labels alone');
  await rail.fill('#composer textarea', 'Local draft');
  await rail.evaluate(() => { document.querySelector('#workspace').scrollTop = 600; document.querySelector('#chatScroll').scrollTop = 200; });
  await rail.evaluate(ids => { window.firstRailRow = document.querySelector('#sessionRail [data-id="'+ids[0]+'"]'); roster[1].waiting = true; paintRoster(); }, ids);
  assert.equal(await rail.evaluate(() => firstRailRow === document.querySelector('#sessionRail [data-id]')), true, 'roster status changes do not replace or reorder rows');
  await rail.locator('#sessionRail [data-id="'+ids[1]+'"]').click();
  await rail.waitForFunction(id => active === id, ids[1]);
  await rail.locator('#sessionRail [data-id="'+ids[0]+'"]').click();
  await rail.waitForFunction(id => active === id && location.hash === '#'+id+'/page' && document.querySelector('#workspace').scrollTop >= 590, ids[0]);
  assert.equal(await rail.inputValue('#composer textarea'), 'Local draft');
  assert(Math.abs(await rail.locator('#chatScroll').evaluate(el => el.scrollTop) - 200) < 5, 'chat position restored');
  await rail.evaluate(() => { window.railWorkAnchor = captureReadingAnchor(workspace); });
  assert(await rail.evaluate(() => !!railWorkAnchor), 'visible Page anchor captured');
  await rail.locator('#compactRail').click();
  assert(Math.abs(await rail.evaluate(() => railWorkAnchor.range.getBoundingClientRect().top - railWorkAnchor.top)) < 3, 'compact reflow preserves Page reading anchor');
  await rail.locator('#compactRail').click();
  assert(Math.abs(await rail.evaluate(() => railWorkAnchor.range.getBoundingClientRect().top - railWorkAnchor.top)) < 3, 'expanded reflow preserves Page reading anchor');
  await rail.locator('#openMap').click();
  await rail.waitForFunction(id => location.hash === '#'+id+'/map', ids[0]);
  await rail.locator('#sessionRail [data-id="'+ids[1]+'"]').click();
  await rail.waitForFunction(id => active === id, ids[1]);
  await rail.locator('#sessionRail [data-id="'+ids[0]+'"]').click();
  await rail.waitForFunction(id => active === id && location.hash === '#'+id+'/map', ids[0]);
  await rail.setViewportSize({width:1100,height:700});
  assert.equal(await rail.locator('#sessionRail').isVisible(), true, 'rail at desktop boundary');
  assert(await rail.locator('#workspace').evaluate(el => el.getBoundingClientRect().width) >= 360, 'split pane retains minimum width');
  await rail.locator('#compactRail').click();
  assert.equal(await rail.locator('#compactRail').getAttribute('aria-pressed'), 'true');
  assert.equal(Math.round(await rail.locator('#sessionRail').evaluate(el => el.getBoundingClientRect().width)), 166);
  await rail.locator('#openPage').click();
  await rail.waitForFunction(() => !document.querySelector('#document').hidden && document.querySelector('#document').textContent.includes('Long page'));
  const dividerBefore = await rail.locator('#live').evaluate(el => el.getBoundingClientRect().width);
  await rail.locator('#splitDivider').focus();
  await rail.keyboard.press('ArrowRight');
  assert(await rail.locator('#live').evaluate(el => el.getBoundingClientRect().width) > dividerBefore, 'divider works with compact rail');
  await rail.evaluate(ids => {
    window.peekCalls = [];
    window.syncPeeks = () => peekCalls.push({connected, ids: roster.map(s => s.id)});
    synthetic.emit('root', {sessions:[{id:ids[1],name:'Other',running:true,waiting:false}],version:'test',work:[]});
  }, ids);
  await rail.waitForFunction(id => !document.querySelector('#sessionRail [data-id="'+id+'"]'), ids[0]);
  assert.deepEqual(await rail.evaluate(() => peekCalls[0]), {connected:true, ids:[ids[1]]}, 'removal sync sees new roster');
  await rail.evaluate(() => synthetic.close('root'));
  await rail.waitForFunction(() => peekCalls.some(call => !call.connected));
  assert.equal(await rail.locator('#sessionRail').isHidden(), true, 'disconnection hides stale roster');
  // Restore connectivity for the collapse persistence check.
  await rail.evaluate(ids => { connected = true; roster = ids.map((id, i) => ({id,name:'Synthetic '+i})); paintRoster(); }, ids);
  await rail.locator('#toggleRail').click();
  assert.equal(await rail.locator('#toggleRail').getAttribute('aria-expanded'), 'false');
  await rail.reload();
  assert.equal(await rail.locator('#toggleRail').getAttribute('aria-expanded'), 'false', 'collapsed state persisted');
  await rail.locator('#toggleRail').click();
  assert.equal(await rail.locator('#compactRail').getAttribute('aria-pressed'), 'true', 'compact state persisted');
  await rail.setViewportSize({width:1099,height:700});
  assert.equal(await rail.locator('#sessionRail').isVisible(), false, 'narrow layout has no desktop rail');
  await rail.close();
  console.log('PASS persistent desktop rail, stable rows and session round trip');
  assert.deepEqual(errors, [], 'all synthetic browser pages completed without uncaught errors');
  await context.close();
} finally { await browser.close(); }
