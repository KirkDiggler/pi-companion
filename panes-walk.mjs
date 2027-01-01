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
    `<style>${readFileSync('surface-panes.css', 'utf8')}</style><div id="workarea"><div id="live"><div id="chatScroll">Chat</div><form id="composer"><textarea aria-label="Message">Unfinished thought</textarea></form></div><div id="splitDivider"></div><section id="workspace" hidden></section></div>`,
  );
  await page.addScriptTag({ path: 'node_modules/markdown-it/dist/browser/markdown-it.umd.min.js' });
  await page.addScriptTag({
    content: `
    let active = 'conversation', connected = true, artifactOpen = false;
    const workarea = document.querySelector('#workarea'), wideLayout = matchMedia('(min-width: 1100px)');
    const md = window.markdownit({html:false, linkify:true}).disable('image');
    md.linkify.set({fuzzyLink:false, fuzzyEmail:false});
    md.validateLink = href => /^https?:\\/\\//i.test(href);
    window.calls = []; window.pending = [];
    window.withSurfaceLayout = fn => fn();
    window.readSaved = async args => { calls.push(args); if (args.id === 'slow') return new Promise(resolve => pending.push(resolve));
      if (args.view === 'sections') return {revision:'rev', sections:[{index:0,name:'First'}],next:20,returnedCharacters:50};
      if (args.view === 'section') return {revision:'rev', markdown:'Section body <img src=x onerror=alert(1)> ![image](https://example.test/i) [bad](javascript:alert(1))', returnedCharacters:12};
      if (args.view === 'full') return {revision:'rev',markdown: args.offset ? 'tail' : 'first', next:args.offset ? undefined : 5,returnedCharacters:5};
      return {revision:'rev',title:'Sample',kind:'page',summary:'Summary',characters:9,children:0,returnedCharacters:50}; };
    window.setState = (c,a,p) => { connected=c; active=a; artifactOpen=p; };
  `,
  });
  await page.addScriptTag({ path: 'surface-panes.js' });
  await page.evaluate(() => window.workspaceSurface.sync());
  assert.equal(await page.locator('button[data-surface-layout]').count(), 4);
  assert.equal(await page.locator('#workarea').evaluate((e) => e.classList.contains('surface-open')), false);
  await page.getByRole('button', { name: 'Two halves' }).click();
  assert.equal(await page.locator('.surface-pane:visible').count(), 1);
  await page.getByRole('button', { name: 'Conversation only' }).click();
  const item = {
    id: 'a',
    title: 'Alpha',
    summary: 'Quick summary',
    kind: 'page',
    characters: 123,
    children: 0,
  };
  await page.evaluate((item) => window.workspaceSurface.open({ workspace: 'w', name: 'Home', item }), item);
  await page.getByText('Quick summary').waitFor();
  assert.equal(await page.evaluate(() => calls.length), 0, 'opening uses listing summary only');
  assert(await page.locator('#workarea').evaluate((e) => e.classList.contains('surface-open')));
  assert.equal(await page.locator('.surface-pane').count(), 3);
  const [chatBox, firstBox, secondBox] = await Promise.all([
    page.locator('#live').boundingBox(),
    page.locator('.surface-pane').nth(0).boundingBox(),
    page.locator('.surface-pane').nth(1).boundingBox(),
  ]);
  assert(
    chatBox.x + chatBox.width <= firstBox.x && firstBox.y + firstBox.height <= secondBox.y,
    'chat at left and two stacked references',
  );
  await page.evaluate(() =>
    window.workspaceSurface.open({
      workspace: 'w',
      name: 'Home',
      item: { id: 'b', title: 'Beta', summary: 'Second summary', kind: 'page', characters: 5, children: 0 },
    }),
  );
  await page.getByText('Second summary').waitFor();
  assert.equal(await page.locator('textarea').inputValue(), 'Unfinished thought');
  await page.locator('.surface-pane').first().getByRole('button', { name: 'Sections', exact: true }).click();
  await page.getByRole('button', { name: 'First', exact: true }).click();
  await page.getByText(/Section body/).waitFor();
  assert.equal(
    await page
      .locator('.surface-markdown img, .surface-markdown script, .surface-markdown a[href^="javascript:"]')
      .count(),
    0,
    'saved markdown cannot load images or execute HTML or unsafe links',
  );
  assert.equal(await page.evaluate(() => calls.at(-1).revision), 'rev');
  await page.locator('.surface-pane').first().getByRole('button', { name: 'Full page' }).click();
  await page.getByRole('button', { name: 'Load more' }).click();
  assert.deepEqual(await page.evaluate(() => calls.at(-1)), {
    workspace: 'w',
    id: 'a',
    view: 'full',
    offset: 5,
    revision: 'rev',
  });
  assert(
    await page.evaluate(() => !!document.activeElement.closest('.surface-pane')),
    'focus stays in the reading pane',
  );
  await page.getByRole('button', { name: 'Previous part' }).click({ timeout: 1500 });
  await page.locator('.surface-pane pre').filter({ hasText: 'first' }).waitFor({ timeout: 1500 });
  assert.equal(await page.evaluate(() => calls.at(-1).offset), 0);
  await page.getByRole('button', { name: 'Four quarters' }).click();
  const [chatQuarter, leftQuarter, rightQuarter] = await Promise.all([
    page.locator('#live').boundingBox(),
    page.locator('.surface-pane').nth(0).boundingBox(),
    page.locator('.surface-pane').nth(1).boundingBox(),
  ]);
  assert(
    chatQuarter.y + chatQuarter.height <= leftQuarter.y &&
      chatQuarter.x + chatQuarter.width <= rightQuarter.x,
    'four-quarter geometry',
  );
  await page.locator('.surface-pane').nth(2).getByRole('button', { name: 'Use this pane' }).click();
  await page.evaluate(() =>
    window.workspaceSurface.open({
      workspace: 'w',
      name: 'Home',
      item: { id: 'c', title: 'Gamma', summary: 'Third summary', kind: 'page', characters: 5, children: 0 },
    }),
  );
  await page.getByText('Third summary').waitFor();
  await page.locator('.surface-pane').nth(2).getByRole('button', { name: 'Focus reference' }).click();
  await page.keyboard.press('Escape');
  assert(await page.locator('#live').isVisible());
  await page.locator('.surface-pane').nth(1).getByRole('button', { name: 'Close reference' }).click();
  assert.equal(await page.getByText('Second summary').count(), 0);
  // Clear must invalidate even a reply which arrives after a new open.
  await page.locator('.surface-pane').first().getByRole('button', { name: 'Use this pane' }).click();
  await page.evaluate(() =>
    window.workspaceSurface.open({
      workspace: 'w',
      name: 'Home',
      item: { id: 'slow', title: 'Slow', summary: 'Waiting', kind: 'page', characters: 1, children: 0 },
    }),
  );
  await page.locator('.surface-pane').first().getByRole('button', { name: 'Sections', exact: true }).click();
  await page.evaluate(() => {
    window.workspaceSurface.clear();
    pending[0]({ revision: 'old', sections: [{ index: 0, name: 'Stale response' }] });
  });
  await page.waitForTimeout(50);
  assert.equal(await page.getByText('Stale response').count(), 0);
  assert.equal(await page.locator('textarea').inputValue(), 'Unfinished thought');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(100);
  await page.evaluate((item) => window.workspaceSurface.open({ workspace: 'w', name: 'Home', item }), item);
  await page.getByRole('button', { name: 'Back to draft' }).click();
  assert(await page.locator('textarea').isVisible());
  assert.equal(await page.locator('textarea').inputValue(), 'Unfinished thought');
  await page.evaluate((item) => window.workspaceSurface.open({ workspace: 'w', name: 'Home', item }), item);
  await page.keyboard.press('Escape');
  assert(await page.locator('textarea').isVisible(), 'Escape returns to draft on mobile');
  await page.evaluate((item) => window.workspaceSurface.open({ workspace: 'w', name: 'Home', item }), item);
  await page.getByRole('button', { name: 'Close reference' }).click();
  assert(await page.locator('textarea').isVisible(), 'mobile reference can be closed independently');
  await page.evaluate(() => {
    setState(false, 'conversation', false);
    window.workspaceSurface.sync();
  });
  assert.equal(await page.locator('button[data-surface-layout]:visible').count(), 0);
  console.log(
    'panes walk passed: layouts, summaries, pinned reads, replacement, focus, stale replies, mobile draft and offline',
  );
} finally {
  await browser.close();
}
