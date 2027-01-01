// Standalone synthetic browser walk for the workspace rail; no live data.
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const browser = await chromium.launch({
  executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  headless: true,
});
try {
  const page = await browser.newPage({ viewport: { width: 1300, height: 800 } });
  await page.setContent(
    `<style>${readFileSync('surface-rail.css', 'utf8')}</style><header><div class="row"><button id="toggleRail">Sessions</button></div></header><aside id="sessionRail"><div class="rail-heading">Sessions</div><nav id="railRows"><button data-id="a">Alpha</button><button data-id="b">Beta</button><button data-id="c">Unbound</button></nav></aside><textarea id="draft"></textarea>`,
  );
  await page.addScriptTag({
    content: `let active='a', connected=true, artifactOpen=false;
    let roster=[{id:'a',name:'Alpha',workspaceId:'one'},{id:'b',name:'Beta',workspaceId:'two'},{id:'c',name:'Unbound'}];
    let views=new Map(); let railOpen=true; function updateRail(){document.querySelector('#sessionRail').hidden=!railOpen || !connected}
    window.calls=[];window.opens=[];window.switches=[];
    document.querySelectorAll('#railRows button').forEach(b=>b.onclick=()=>switches.push(b.dataset.id));
    window.readSaved=async a=>{calls.push(a||{}); if(window.fail)throw Error('secret'); if(window.delay)await new Promise(r=>setTimeout(r,150));
      if(!a)return {items:window.empty ? [] : [{id:'one',name:'One'},{id:'two',name:'Two'}]};
      if(window.failRoot && a.workspace==='one')throw Error('root secret');
      if(a.offset)return {items:[{id:'later',kind:'page',title:'Later',summary:'Next',characters:1,children:0}],revision:'r'};
      if(a.parent)return {items:[{id:'nested',kind:'page',title:'Nested',summary:'Child',characters:10,children:0}],revision:'r'};
      return {items:[{id:'p',kind:'page',title:'Page '+a.workspace,summary:'Summary',characters:12,children:0},{id:'d',kind:'directory',title:'Folder',summary:'Directory',characters:5,children:1}],revision:'r',next: a.workspace==='one' ? 20 : undefined};};
    window.workspaceSurface={open:x=>opens.push(x)};`,
  });
  await page.addScriptTag({ content: readFileSync('surface-rail.js', 'utf8') });
  await page.evaluate(() => workspaceRail.sync());
  await page.getByRole('button', { name: 'Page one' }).waitFor();
  assert.deepEqual(await page.evaluate(() => calls), [{}, { workspace: 'one' }]);
  await page.getByText('Two', { exact: true }).click();
  await page.getByText('Page two', { exact: true }).waitFor();
  assert.equal(await page.locator('.surface-rail-home[open]').count(), 1);
  assert(await page.locator('#railRows [data-id=a]').isVisible());
  await page.getByText('One', { exact: true }).click();
  await page.getByText('Page one', { exact: true }).waitFor();
  assert.equal(await page.locator('#railRows [data-id=a]').isVisible(), false);
  assert.equal(await page.locator('#railRows [data-id=c]').isVisible(), true);
  await page.getByRole('button', { name: 'Page one' }).click();
  assert.equal((await page.evaluate(() => opens[0])).item.summary, 'Summary');
  assert.deepEqual(await page.evaluate(() => switches), []);
  await page.getByRole('button', { name: 'Load more' }).click();
  await page.getByRole('button', { name: 'Later' }).waitFor();
  assert.deepEqual(await page.evaluate(() => calls.at(-1)), { workspace: 'one', offset: 20, revision: 'r' });
  await page.locator('#workspaceRail').getByText('Folder').first().click();
  await page.getByRole('button', { name: 'Nested' }).waitFor();
  assert.deepEqual(await page.evaluate(() => calls.at(-1)), { workspace: 'one', parent: 'd' });
  await page.locator('#workspaceRail').getByRole('button', { name: /Alpha/ }).click();
  assert.deepEqual(await page.evaluate(() => switches), ['a']);
  await page.locator('#workspaceRail').getByRole('button', { name: /Alpha/ }).focus();
  await page.evaluate(() => {
    views.set('a', { text: 'draft' });
    workspaceRail.sync();
    workspaceRail.sync();
  });
  assert.equal(
    await page
      .locator('#workspaceRail')
      .getByRole('button', { name: /Alpha/ })
      .evaluate((el) => el === document.activeElement),
    true,
  );
  assert.equal(await page.evaluate(() => switches.length), 1);
  await page.evaluate(() => {
    artifactOpen = true;
    workspaceRail.sync();
  });
  assert.equal(await page.locator('#workspaceRail').isVisible(), false);
  assert.equal(await page.locator('#railRows [data-id=a]').isVisible(), true);
  await page.evaluate(() => {
    artifactOpen = false;
    workspaceRail.sync();
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Workspaces', exact: true }).click();
  assert.equal(await page.locator('#sessionRail').isVisible(), true);
  await page.locator('#workspaceRailRefresh').click();
  await page.getByRole('button', { name: 'Page one' }).waitFor();
  assert.equal(await page.locator('#sessionRail').isVisible(), true, 'refresh keeps mobile drawer open');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#sessionRail').isVisible(), false);
  await page.getByRole('button', { name: 'Workspaces', exact: true }).click();
  await page.locator('#workspaceRailBackdrop').click({ position: { x: 380, y: 400 } });
  assert.equal(await page.locator('#sessionRail').isVisible(), false);
  await page.setViewportSize({ width: 1300, height: 800 });
  // The media-query listener must restore the desktop rail after the drawer closes.
  await page.locator('#sessionRail').waitFor();
  await page.evaluate(() => {
    window.fail = true;
    document.querySelector('#workspaceRailRefresh').click();
  });
  await page.getByText('Saved work is unavailable.').waitFor();
  assert.equal(await page.locator('#railRows [data-id=a]').isVisible(), true);
  assert(!(await page.locator('body').innerText()).includes('secret'));
  await page.evaluate(() => {
    window.fail = false;
    window.failRoot = true;
    document.querySelector('#workspaceRailRefresh').click();
  });
  await page.getByText('Could not load · Retry').waitFor();
  assert.equal(await page.locator('#railRows [data-id=a]').isVisible(), true);
  assert.equal(
    await page.locator('#railRows [data-id=b]').isVisible(),
    true,
    'collapsed workspace keeps its conversation reachable',
  );
  await page.evaluate(() => {
    window.failRoot = false;
    window.empty = true;
    document.querySelector('#workspaceRailRefresh').click();
  });
  await page.getByText('No saved workspaces yet.').waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#workspaceRailTrigger').waitFor();
  await page.locator('#sessionRail').waitFor({ state: 'hidden' });
  await page.setViewportSize({ width: 1300, height: 800 });
  await page.locator('#sessionRail').waitFor();
  assert.equal(await page.locator('#railRows [data-id=b]').isVisible(), true);
  await page.evaluate(() => {
    window.empty = false;
    window.delay = true;
    document.querySelector('#workspaceRailRefresh').click();
    active = '';
    workspaceRail.sync();
  });
  await page.waitForTimeout(250);
  assert.equal(await page.locator('#workspaceRail').isVisible(), false);
  console.log('rail walk passed');
} finally {
  await browser.close();
}
