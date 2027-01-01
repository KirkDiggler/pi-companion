// Standalone synthetic browser walk; no hub or live data.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const browser = await chromium.launch({
  executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  headless: true,
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.setContent(
    `<style>body{margin:0}#sessionRail{width:230px;position:absolute;left:0;top:0;bottom:0}#workarea{margin-left:230px;height:900px}#live{display:flex;flex-direction:column} ${readFileSync('surface-panes.css', 'utf8')} ${readFileSync('surface-picker.css', 'utf8')}</style><div id="sessionRail"></div><div id="workarea"><div id="live"><div id="chatScroll">Chat</div><form id="composer"><textarea>Draft</textarea></form></div></div>`,
  );
  await page.evaluate(() => document.body.classList.add('rail-open'));
  await page.addScriptTag({ path: 'node_modules/markdown-it/dist/browser/markdown-it.umd.min.js' });
  await page.addScriptTag({
    content: `
    let active='one', connected=true, artifactOpen=false, roster=[{id:'one'},{id:'two'}];
    const workarea=document.querySelector('#workarea'), wideLayout=matchMedia('(min-width: 1100px)');
    const md=window.markdownit({html:false,linkify:true}).disable('image'); md.linkify.set({fuzzyLink:false,fuzzyEmail:false}); md.validateLink=href=>/^https?:\\/\\//i.test(href);
    window.calls=[];window.pending=[];window.pendingHomes=[];window.delayHomes=false;window.withSurfaceLayout=fn=>fn();
    const items=[{id:'a',title:'Alpha',summary:'Alpha summary',kind:'page',characters:100},{id:'folder',title:'Folder',summary:'Folder summary',kind:'directory',children:1},{id:'b',title:'Beta',summary:'Beta summary',kind:'page',characters:200}];
    window.readSaved=async args=>{calls.push(args||null);if(!args){if(window.delayHomes)return new Promise(resolve=>pendingHomes.push(resolve));return {items:[{id:'w',name:'Workspace'}]};}if(!args.id)return {revision:'r1',items:args.parent?[items[2]]:items};if(args.id==='slow')return new Promise(resolve=>pending.push(resolve));if(args.id==='changed')throw new Error('revision changed');if(args.offset)return {revision:'r1',markdown:'tail',returnedCharacters:4};if(args.id==='b')return {revision:'r1',markdown:'first',next:5,returnedCharacters:5};return {revision:'r1',markdown:'# Heading one\\n\\n'+('Long text '.repeat(400))+'\\n\\n## Heading two\\n\\n<img src=x onerror=alert(1)> ![image](https://example.test/i) [bad](javascript:alert(1))',returnedCharacters:4000};};
    window.switchTo=id=>{workspaceSurface.clear();active=id;workspaceSurface.sync()};
    window.setState=(c,a,r,art=false)=>{connected=c;active=a;roster=r;artifactOpen=art;workspaceSurface.sync()};
  `,
  });
  await page.addScriptTag({ path: 'surface-picker.js' });
  await page.addScriptTag({ path: 'surface-panes.js' });
  const open = (item) =>
    page.evaluate(
      (item) => workspaceSurface.open({ workspace: 'w', name: 'Workspace', item, revision: 'r1' }),
      item,
    );
  const alpha = { id: 'a', title: 'Alpha', summary: 'Alpha summary', kind: 'page', characters: 100 };
  await open(alpha);
  await page.locator('.surface-markdown h1').waitFor();
  assert.deepEqual(
    await page.evaluate(() => calls[0]),
    { workspace: 'w', id: 'a', view: 'full' },
    'direct read starts a new snapshot even when the rail is cached',
  );
  assert.equal(await page.locator('.surface-pane:visible').count(), 1, 'single tall reference');
  assert.equal(
    await page
      .locator('.surface-markdown img, .surface-markdown script, .surface-markdown a[href^="javascript:"]')
      .count(),
    0,
  );
  assert.equal(await page.locator('.surface-actions button').count(), 2, 'local heading jumps');
  const first = page.locator('.surface-pane').first();
  await first.locator('.picker-trigger').hover();
  await first.locator('.page-picker .pill').first().waitFor();
  await first.locator('.page-picker .pill').filter({ hasText: 'Beta' }).hover();
  assert.equal(await first.locator('.pill-hint').textContent(), 'Beta summary');
  assert.equal(
    await first.locator('.surface-heading strong').textContent(),
    'Alpha',
    'hover does not change page',
  );
  await first.locator('.page-picker .pill-folder').filter({ hasText: 'Folder' }).click();
  await first.locator('.page-picker .pill').filter({ hasText: 'Beta' }).waitFor();
  await first.locator('.page-picker .pill').filter({ hasText: 'Beta' }).click();
  await first.getByText('Load more').waitFor();
  assert.equal(await first.locator('.surface-heading strong').textContent(), 'Beta');
  await first.getByText('Load more').click();
  assert.equal(await page.evaluate(() => calls.at(-1).offset), 5);
  await first.getByText('Previous part').click();
  assert.equal(await page.evaluate(() => calls.at(-1).offset), 0);
  await first.locator('.compare-trigger').click();
  await first.locator('.page-picker .pill').filter({ hasText: 'Alpha' }).click();
  await page.locator('.surface-pane').nth(1).locator('.surface-markdown').waitFor();
  assert.equal(await page.locator('.surface-pane:visible').count(), 2, 'comparison explicitly adds pane');
  // Selecting an already-open page affects this pane, not the other pane.
  await first.locator('.picker-trigger').click();
  await first.locator('.page-picker .pill').filter({ hasText: 'Alpha' }).click();
  assert.equal(await first.locator('.surface-heading strong').textContent(), 'Alpha');
  assert.equal(
    await page.locator('.surface-pane').nth(1).locator('.surface-heading strong').textContent(),
    'Alpha',
  );
  assert.equal(await page.locator('textarea').inputValue(), 'Draft');
  await page.locator('.surface-pane').nth(1).getByRole('button', { name: 'Focus reference' }).click();
  await page.keyboard.press('Escape');
  assert(await page.locator('#live').isVisible());
  assert.equal(await page.locator('[role=separator]').count(), 2, 'two accessible grips');
  const railGrip = page.getByRole('separator', { name: 'Workspace sidebar width' });
  const railBefore = await railGrip.getAttribute('aria-valuenow');
  await railGrip.focus();
  await page.keyboard.press('ArrowRight');
  assert.notEqual(
    await railGrip.getAttribute('aria-valuenow'),
    railBefore,
    'sidebar grip changes its own width',
  );
  const grip = page.getByRole('separator', { name: 'Conversation width' });
  await grip.focus();
  await page.keyboard.press('ArrowRight');
  const width = await grip.getAttribute('aria-valuenow');
  const body = page.locator('.surface-pane').nth(1).locator('.surface-body');
  await body.evaluate((e) => (e.scrollTop = 200));
  const top = await body.evaluate((e) => e.scrollTop);
  assert(top > 0);
  await page.evaluate(() => switchTo('two'));
  assert.equal(await page.locator('.surface-pane:visible').count(), 0);
  await open({ id: 'slow', title: 'Slow', summary: 'Waiting', kind: 'page' });
  await page.evaluate(() => switchTo('one'));
  await page.evaluate(() => pending[0]({ revision: 'old', markdown: 'STALE', returnedCharacters: 5 }));
  await page.waitForTimeout(30);
  assert.equal(await page.getByText('STALE').count(), 0);
  assert.equal(await page.locator('.surface-pane:visible').count(), 2);
  assert.equal(await grip.getAttribute('aria-valuenow'), width);
  assert.equal(
    await page
      .locator('.surface-pane')
      .nth(1)
      .locator('.surface-body')
      .evaluate((e) => e.scrollTop),
    top,
  );
  await page.getByRole('button', { name: 'Four quarters' }).click();
  assert.equal(await page.locator('.surface-pane:visible').count(), 3);
  await page.getByRole('button', { name: 'Half and two quarters' }).click();
  assert.equal(await page.locator('.surface-pane:visible').count(), 2);
  await page.locator('.surface-pane').first().getByRole('button', { name: 'Close reference' }).click();
  assert.equal(
    await page.locator('.surface-pane:visible').count(),
    1,
    'closing one leaves one tall reference',
  );
  assert.equal(await page.locator('.surface-pane:visible .surface-heading strong').textContent(), 'Alpha');
  await page.evaluate(() => setState(true, 'one', [{ id: 'two' }]));
  assert.equal(await page.locator('.surface-pane:visible').count(), 0, 'removed conversation is forgotten');
  await page.evaluate(() => setState(true, 'one', [{ id: 'one' }, { id: 'two' }]));
  assert.equal(await page.locator('.surface-pane:visible').count(), 0, 'removed references never restored');
  await open(alpha);
  await page.evaluate(() => (window.delayHomes = true));
  await first.locator('.picker-trigger').click();
  await page.waitForFunction(() => pendingHomes.length === 1);
  const callCount = await page.evaluate(() => calls.length);
  await page.evaluate(() => {
    switchTo('two');
    pendingHomes[0]({ items: [{ id: 'w', name: 'Workspace' }] });
  });
  await page.waitForTimeout(30);
  assert.equal(
    await page.evaluate((n) => calls.slice(n).filter((call) => call && !call.id).length, callCount),
    0,
    'detached picker cannot continue its read after switching',
  );
  await page.evaluate(() => {
    window.delayHomes = false;
    switchTo('one');
  });
  await page.evaluate(() => setState(true, 'one', [{ id: 'one' }, { id: 'two' }], true));
  assert.equal(await page.locator('.surface-pane:visible').count(), 0, 'other views hide references');
  await page.evaluate(() => setState(true, 'one', [{ id: 'one' }, { id: 'two' }]));
  assert.equal(
    await page.locator('.surface-pane:visible').count(),
    1,
    'conversation reference restored after other view',
  );
  await page.evaluate(() => setState(false, 'one', [{ id: 'one' }, { id: 'two' }]));
  await page.evaluate(() => setState(true, 'one', [{ id: 'one' }, { id: 'two' }]));
  assert.equal(await page.locator('.surface-pane:visible').count(), 0, 'disconnect forgets references');
  await open({ id: 'changed', title: 'Changed', summary: 'Original summary', kind: 'page' });
  await page.locator('.surface-error').waitFor();
  const failedReads = await page.evaluate(() => calls.filter((call) => call?.id === 'changed').length);
  await page.evaluate(() => {
    switchTo('two');
    switchTo('one');
  });
  assert.equal(
    await page.evaluate(() => calls.filter((call) => call?.id === 'changed').length),
    failedReads,
    'revision errors require explicit reopening',
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(100);
  await open(alpha);
  const mobileBody = page.locator('.surface-pane:visible .surface-body');
  await mobileBody.locator('.surface-markdown').waitFor();
  await mobileBody.evaluate((el) => (el.scrollTop = 240));
  await page.waitForFunction(
    () => document.querySelector('.surface-pane:not([hidden]) .surface-body').scrollTop === 240,
  );
  await page.getByRole('button', { name: 'Back to draft' }).click();
  assert(await page.locator('textarea').isVisible());
  await open(alpha);
  assert.equal(await mobileBody.evaluate((el) => el.scrollTop), 240, 'mobile reading position');
  await page.keyboard.press('Escape');
  assert(await page.locator('textarea').isVisible());
  console.log(
    'panes walk passed: direct reads and pinned continuations, safe markdown, heading jumps, hover and directory picker, comparison, paging, grips, conversation memory, stale replies, roster removal, disconnect and mobile',
  );
} finally {
  await browser.close();
}
