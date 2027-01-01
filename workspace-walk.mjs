// Synthetic paired-browser walk. No live hub, sessions, or user data.
import { chromium } from 'playwright-core';
import {
  readFileSync,
  mkdtempSync,
  readdirSync,
  symlinkSync,
  copyFileSync,
  writeFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from 'node:net';
import assert from 'node:assert/strict';

const browser = await chromium.launch({
  executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  headless: true,
});
try {
  // Exercise the real HTTPS route and real scripts with a scratch-only store.
  const dir = mkdtempSync(join(tmpdir(), 'companion-reader-'));
  let phone, context;
  const previousPort = process.env.PI_COMPANION_PORT;
  try {
    for (const entry of readdirSync('.')) {
      if (entry === 'phone.mjs' || entry === 'workspace.mjs') continue;
      symlinkSync(resolve(entry), join(dir, entry));
    }
    copyFileSync('phone.mjs', join(dir, 'phone.mjs'));
    writeFileSync(
      join(dir, 'workspace.mjs'),
      `export async function browseWorkspace(args) {
      if (args.workspace === 'bad') throw Error('private failure');
      if (args.workspace === 'slow') await new Promise(r => setTimeout(r, 250));
      if (args.id) return {id:args.id,kind:'page',title:'Synthetic Page',summary:'Synthetic summary',characters:2,children:0,base:'SECRET',received:args};
      if (args.workspace) return {workspace:{id:args.workspace,name:'Synthetic One'},items:[],stats:{count:0,mean:null,stddev:null,max:null,overThree:0}};
      return {items:[{id:'one',name:'Synthetic One'},{id:'two',name:'Synthetic Two'}]};
    }`,
    );
    const port = await new Promise((done) => {
      const server = createServer();
      server.listen(0, '127.0.0.1', () => {
        const n = server.address().port;
        server.close(() => done(n));
      });
    });
    process.env.PI_COMPANION_PORT = String(port);
    let invitation;
    const { startPhone } = await import(pathToFileURL(join(dir, 'phone.mjs')));
    phone = startPhone('127.0.0.1', {
      report: () => {},
      onInvitation: (text) => {
        invitation = text;
      },
      onClose: () => {},
      snapshot: () => ({ sessions: [], version: 'synthetic', work: [] }),
      active: () => false,
    });
    for (let i = 0; i < 100 && !invitation; i++) await new Promise((r) => setTimeout(r, 50));
    assert(invitation, 'phone invitation');
    const origin = `https://127.0.0.1:${port}`;
    context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 } });
    const client = await context.newPage();
    assert.equal((await client.request.get(origin + '/workspaces')).status(), 401);
    await client.goto(origin);
    await client.locator('#pin').fill(invitation.match(/PIN: (\d+)/)[1]);
    await client.getByRole('button', { name: 'Pair this tab' }).click();
    await client.getByRole('button', { name: 'Workspaces', exact: true }).click();
    await client.getByRole('button', { name: /Synthetic One/ }).click();
    await client.getByText(/0 directories/).waitFor();
    const token = await client.evaluate(() => sessionStorage.getItem('access'));
    const headers = { Authorization: 'Bearer ' + token };
    let response = await client.request.get(
      origin + '/workspaces?workspace=one&id=p&view=section&index=0&offset=12',
      { headers },
    );
    assert.equal(response.status(), 200);
    const projection = await response.json();
    assert.equal(projection.base, undefined);
    assert.equal(projection.received.index, 0);
    assert.equal(projection.received.offset, 12);
    const failed = await client.request.get(origin + '/workspaces?workspace=bad', { headers });
    assert.equal(failed.status(), 404);
    assert(!(await failed.text()).includes('private failure'));
    assert.equal(
      (await client.request.get(origin + '/workspaces?workspace=one&offset=-1', { headers })).status(),
      400,
    );
    assert.equal(
      (await client.request.get(origin + '/workspaces?workspace=one&operation=update', { headers })).status(),
      400,
    );
    assert.equal((await client.request.post(origin + '/workspaces', { headers })).status(), 404);
    const pending = client.request.get(origin + '/workspaces?workspace=slow', { headers });
    await new Promise((r) => setTimeout(r, 100));
    phone.revoke('1');
    assert.equal((await pending).status(), 401, 'revocation suppresses in-flight result');
    assert.equal((await client.request.get(origin + '/workspaces', { headers })).status(), 401);
    console.log(
      'workspace HTTPS walk passed (scratch store, pairing, no sessions, authorization, read-only)',
    );
  } finally {
    await context?.close();
    phone?.stop();
    if (previousPort === undefined) delete process.env.PI_COMPANION_PORT;
    else process.env.PI_COMPANION_PORT = previousPort;
    rmSync(dir, { recursive: true, force: true });
  }
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const html = readFileSync('index.html', 'utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
  await page.setContent(html);
  await page.addScriptTag({
    content: `
    const $ = q => document.querySelector(q);
    const headers = () => ({Authorization:'Bearer synthetic'});
    let locked = false, calls = [];
    function unpair() { locked = true; document.querySelector('#dashboard').hidden = true; document.querySelector('#pair').hidden = false; }
    window.fetch = async (url, options) => {
      calls.push({url, authorization:options.headers.Authorization});
      if (window.deny) return {status:401,ok:false};
      const q = new URL(url, 'https://example.test').searchParams;
      let data;
      if (!q.has('workspace')) data = {items:[{id:'one',name:'Director One'},{id:'two',name:'Director Two'}]};
      else if (q.has('id')) data = {id:q.get('id'),kind:'page',title:'Principles',summary:'A short summary',characters:9000,children:0,sections:[{index:0,name:'Context',level:2}],markdown:q.get('view') === 'full' ? 'Saved content <img src=x onerror=window.bad=true>' : q.get('view') === 'section' ? 'Section content' : undefined, next:q.get('view') === 'full' && !q.has('offset') ? 8000 : undefined};
      else data = {workspace:{id:q.get('workspace'),name:q.get('workspace') === 'one' ? 'Director One' : 'Director Two'},parent:q.get('parent') || 'root',items:q.get('parent') ? [{id:'page',kind:'page',title:'Principles',summary:'A short summary',characters:9000,children:0}] : [{id:'dir',kind:'directory',title:'Ideas',summary:'Purpose of ideas',characters:10,children:1}],stats:{count:4,mean:2,stddev:1,max:4,overThree:1}};
      return {status:200,ok:true,json:async()=>data};
    };
  `,
  });
  await page.addScriptTag({ path: 'workspace.js' });
  await page.evaluate(() => {
    $('#pair').hidden = true;
    $('#dashboard').hidden = false;
  });
  await page.getByRole('button', { name: 'Workspaces', exact: true }).click();
  await page.getByRole('button', { name: /Director One/ }).click();
  assert.match(await page.locator('#workspaceReader').innerText(), /Purpose of ideas|directory/i);
  assert.match(await page.locator('#workspaceReader').innerText(), /4.*2/s);
  await page.getByRole('button', { name: /Ideas/ }).click();
  await page.getByRole('button', { name: /Principles/ }).click();
  assert.match(await page.locator('#workspaceReader').innerText(), /A short summary/);
  await page.getByRole('button', { name: 'Sections', exact: true }).click();
  await page.getByRole('button', { name: /Context/ }).click();
  assert.match(await page.locator('#workspaceReader').innerText(), /Section content/);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('button', { name: 'Full page', exact: true }).click();
  assert.match(await page.locator('#workspaceReader').innerText(), /Saved content/);
  assert.equal(await page.locator('#workspaceReader img').count(), 0);
  assert.equal(await page.evaluate(() => window.bad), undefined);
  await page.getByRole('button', { name: /Load more/ }).click();
  assert(await page.evaluate(() => calls.some((c) => c.url.includes('offset=8000'))));
  assert(await page.evaluate(() => calls.every((c) => c.authorization === 'Bearer synthetic')));
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.getByRole('button', { name: 'Close workspaces' }).click();
  await page.getByRole('button', { name: 'Workspaces', exact: true }).click();
  await page.getByRole('button', { name: /Director Two/ }).click();
  assert.match(await page.locator('#workspaceReader').innerText(), /Director Two/);
  await page.getByRole('button', { name: 'Close workspaces' }).click();
  await page.evaluate(() => {
    window.deny = true;
  });
  await page.getByRole('button', { name: 'Workspaces', exact: true }).click();
  await page.waitForFunction(() => locked);
  assert.equal(await page.locator('#pair').isVisible(), true);
  console.log('workspace browser walk passed (synthetic store, no sessions, 390px, authorization)');
} finally {
  await browser.close();
}
