// Two actual Pi processes, scripted localhost model, then a fresh HTTPS reader with no terminals.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { startPhone } from './phone.mjs';
const root = mkdtempSync('/tmp/pc-workspaces-');
const agent = root + '/agent';
mkdirSync(agent);
const children = [];
let browser,
  phone,
  call,
  seq = 0;
const env = {
  HOME: root,
  USER: 'fixture',
  PATH: process.env.PATH,
  PI_CODING_AGENT_DIR: agent,
  XDG_RUNTIME_DIR: root,
  PI_OFFLINE: '1',
  COMPANION_HOME: root + '/data',
};
const model = createServer(async (req, res) => {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const { messages, tools } = JSON.parse(raw);
  const ask = messages.at(-1).role === 'user' && call;
  if (ask) assert(tools.some((t) => t.function.name === call.name));
  const delta = ask
    ? {
        role: 'assistant',
        tool_calls: [
          {
            index: 0,
            id: 'call' + ++seq,
            type: 'function',
            function: { name: call.name, arguments: JSON.stringify(call.args) },
          },
        ],
      }
    : {
        role: 'assistant',
        content: 'A long wrapping conversation for checking reading positions. '.repeat(60),
      };
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  for (const choice of [
    { delta, finish_reason: null },
    { delta: {}, finish_reason: ask ? 'tool_calls' : 'stop' },
  ])
    res.write(
      'data: ' +
        JSON.stringify({
          id: 'fixture',
          object: 'chat.completion.chunk',
          created: 1,
          model: 'demo',
          choices: [{ index: 0, ...choice }],
        }) +
        '\n\n',
    );
  res.end('data: [DONE]\n\n');
});
async function wait(fn, label) {
  for (let i = 0; i < 220; i++) {
    const v = fn();
    if (v) return v;
    await sleep(50);
  }
  throw Error('Timed out: ' + label);
}
function terminal(sessionFile) {
  const child = spawn(
    'pi',
    [
      '--mode',
      'rpc',
      '--offline',
      ...(sessionFile ? ['--session', sessionFile] : []),
      '--no-approve',
      '--no-context-files',
      '--no-mcp',
      '--no-skills',
      '--no-prompt-templates',
      '--no-builtin-tools',
      '--no-extensions',
      '-e',
      resolve('bridge.ts'),
      '--model',
      'sample/demo',
    ],
    { cwd: root, env, stdio: ['pipe', 'pipe', 'inherit'] },
  );
  children.push(child);
  let events = [];
  const send = (msg) => child.stdin.write(JSON.stringify(msg) + '\n');
  createInterface({ input: child.stdout }).on('line', (line) => {
    const event = JSON.parse(line);
    if (
      event.method === 'confirm' &&
      ['Create saved workspace?', 'Join saved workspace?'].includes(event.title)
    )
      send({ type: 'extension_ui_response', id: event.id, confirmed: true });
    events.push(event);
  });
  async function command(message) {
    events = [];
    const id = String(++seq);
    send({ type: 'prompt', message, id });
    const result = await wait(() => events.find((e) => e.type === 'response' && e.id === id), message);
    assert(result.success, result.error);
  }
  return {
    command,
    rename: (name) => send({ type: 'set_session_name', name }),
    async stopForResume() {
      const id = String(++seq);
      send({ type: 'get_state', id });
      const response = await wait(
        () => events.find((e) => e.type === 'response' && e.id === id),
        'session path',
      );
      const file = response.data.sessionFile;
      assert(file.startsWith(root + '/') && existsSync(file));
      const done = once(child, 'exit');
      child.kill();
      await done;
      return file;
    },
    notice: (re) => wait(() => events.find((e) => e.method === 'notify' && re.test(e.message)), re.source),
    async tool(name, args = {}) {
      call = { name, args };
      await command('Use the specified workspace tool');
      await wait(() => events.some((e) => e.type === 'agent_end'), name);
      const end = events.find((e) => e.type === 'tool_execution_end' && e.toolName === name);
      assert(end && !end.isError, end?.result?.content[0]?.text || name);
      return JSON.parse(end.result.content[0].text);
    },
  };
}
async function free() {
  const s = createServer();
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  const n = s.address().port;
  await new Promise((r) => s.close(r));
  return String(n);
}
try {
  model.listen(0, '127.0.0.1');
  await once(model, 'listening');
  env.PI_COMPANION_PORT = await free();
  writeFileSync(
    agent + '/models.json',
    JSON.stringify({
      providers: {
        sample: {
          baseUrl: `http://127.0.0.1:${model.address().port}/v1`,
          api: 'openai-completions',
          apiKey: 'fixture',
          models: [{ id: 'demo', input: ['text'] }],
        },
      },
    }),
  );
  const a = terminal(),
    b = terminal();
  a.rename('Engineering discussion');
  b.rename('Creative direction');
  await a.command('/remote connect 127.0.0.1');
  const firstPin = await a.notice(/PIN: /);
  await b.command('/join');
  await b.notice(/Joined Companion dashboard/);
  for (const [t, name, area, topic, rule] of [
    [a, 'Engineering', 'Ideas', 'Workspaces', 'Check the live entry point.'],
    [b, 'Creative', 'Field guides', 'Characters', 'Start with a secret.'],
  ]) {
    await t.command('/workspace create ' + name);
    await t.notice(/Workspace created/);
    const create = (kind, title, summary, markdown, parent) =>
      t.tool('create_workspace_page', { kind, title, summary, markdown, parent });
    const { id } = await create(
      'page',
      'Principles',
      'How we work',
      '## Rule\nOriginal\n## Evidence\nUnchanged',
    );
    const { base } = await t.tool('read_workspace', { id });
    await t.tool('update_workspace_page', { id, base, markdown: rule + '\n', index: 0 });
    const dir = await create('directory', area, 'Explore ' + area.toLowerCase());
    await create(
      'page',
      topic,
      'A guide for readers',
      '**The guide body**\n\n![External](https://example.invalid/track)',
      dir.id,
    );
    assert.equal((await t.tool('list_workspace')).workspace.name, name);
  }
  browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome' });
  const tab = await browser.newPage({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 } });
  const errors = [];
  tab.on('pageerror', (err) => errors.push(err.message));
  tab.setDefaultTimeout(3500);
  await tab.goto('https://127.0.0.1:' + env.PI_COMPANION_PORT);
  await tab.fill('#pin', firstPin.message.match(/PIN: (\d{10})/)[1]);
  await tab.getByRole('button', { name: 'Pair this tab' }).click();
  await tab.locator('.session').first().click();
  const draft = tab.locator('#composer textarea');
  await draft.fill('Keep this thought');
  const route = tab.url();
  const homes = tab.locator('.surface-rail-home');
  const other = homes.filter({ hasText: 'Creative' });
  const otherHeading = other.locator('summary').first();
  await otherHeading.waitFor();
  if (!(await other.evaluate((el) => el.open))) await otherHeading.click();
  await other.locator('.surface-rail-session').waitFor();
  await other.getByText('Principles', { exact: true }).click();
  const panes = tab.locator('.surface-pane:visible');
  await panes.first().getByText('Start with a secret.').waitFor();
  assert.equal(await panes.count(), 1);
  await panes.first().locator('.compare-trigger').click();
  const picker = panes.first().locator('.page-picker');
  await picker.getByText('Engineering', { exact: true }).click();
  await picker.getByText('Principles', { exact: true }).click();
  assert.equal(await panes.count(), 2);
  await panes.last().getByText('Check the live entry point.').waitFor();
  assert.equal(tab.url(), route);
  assert.equal(await draft.inputValue(), 'Keep this thought');
  await tab.setViewportSize({ width: 390, height: 844 });
  await tab.locator('#workspaceRailTrigger').click();
  await other.getByText('Principles', { exact: true }).click();
  await tab.locator('.surface-back:visible').click();
  assert.equal(await draft.inputValue(), 'Keep this thought');
  assert.equal(tab.url(), route);
  assert(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await tab.setViewportSize({ width: 1440, height: 900 });
  const builder = terminal();
  builder.rename('Prototype Builder');
  await builder.command('/join');
  await builder.notice(/Joined Companion dashboard/);
  await builder.command('/workspace join Creative');
  await builder.notice(/Workspace joined: Creative/);
  const discussions = other.locator('.surface-rail-session');
  await discussions.nth(1).waitFor();
  assert.equal(await homes.count(), 2);
  assert.equal(await discussions.count(), 2);
  const switchTo = async (name) => {
    const row = discussions.filter({ hasText: name });
    await row.click();
    await tab.locator('#title').filter({ hasText: name }).waitFor();
  };
  await switchTo('Creative direction');
  await draft.fill('Think about the whole story');
  await other.getByText('Principles', { exact: true }).click();
  await panes.first().getByText('Start with a secret.').waitFor();
  await tab.locator('#chatScroll main article').first().waitFor();
  const chat = tab.locator('#chatScroll');
  await chat.evaluate((el) => (el.scrollTop = 1100));
  await tab.waitForTimeout(80);
  const savedTop = await chat.evaluate((el) => el.scrollTop);
  assert(savedTop > 900);
  await tab.evaluate(() => {
    window.mark = captureReadingAnchor(chatScroll);
  });
  await tab.locator('#openArtifact').click();
  await tab.locator('#backChat').waitFor();
  const drift = await tab.evaluate(() => mark.range.getBoundingClientRect().top - mark.top);
  await tab.locator('#backChat').click();
  await panes.first().getByText('Start with a secret.').waitFor();
  console.log('Same-conversation Page detour: text drift', drift);
  await chat.evaluate((el) => (el.scrollTop = 1100));
  await switchTo('Prototype Builder');
  assert.equal(await draft.inputValue(), '');
  assert.equal(await panes.count(), 0);
  await draft.fill('Try a larger cast');
  await other.getByText('Field guides', { exact: true }).click();
  await other.getByText('Characters', { exact: true }).click();
  await panes.first().getByText('The guide body').waitFor();
  await switchTo('Creative direction');
  assert.equal(await draft.inputValue(), 'Think about the whole story');
  await panes.first().getByText('Start with a secret.').waitFor();
  await tab.waitForTimeout(150);
  const restoredTop = await chat.evaluate((el) => el.scrollTop);
  assert(Math.abs(restoredTop - savedTop) < 3, `split chat restored ${restoredTop} instead of ${savedTop}`);
  await switchTo('Prototype Builder');
  assert.equal(await draft.inputValue(), 'Try a larger cast');
  await panes.first().getByText('The guide body').waitFor();
  const shared = await builder.tool('list_workspace');
  assert.equal(shared.workspace.name, 'Creative');
  assert.equal(shared.items[0].title, 'Principles');
  const { id: experiment } = await builder.tool('create_workspace_page', {
    kind: 'page',
    title: 'Experiment',
    summary: 'Compare two casts',
    markdown: 'First pass',
  });
  const source = await b.tool('read_workspace', { id: experiment, view: 'full' });
  assert.equal(source.markdown, 'First pass');
  await b.tool('update_workspace_page', {
    id: experiment,
    base: source.base,
    markdown: 'Try ten characters',
  });
  await switchTo('Creative direction');
  await other.getByText('Characters', { exact: true }).click();
  await panes.first().getByText('The guide body').waitFor();
  const original = await builder.tool('read_workspace', { id: shared.items[0].id });
  await builder.tool('update_workspace_page', {
    id: original.id,
    base: original.base,
    summary: 'Updated by another writer',
  });
  await switchTo('Prototype Builder');
  await other.getByText('Principles', { exact: true }).click();
  await panes.first().getByText('Updated by another writer').waitFor();
  await b.tool('update_workspace_page', {
    id: original.id,
    base: (await b.tool('read_workspace', { id: original.id })).base,
    summary: 'Updated while open',
  });
  await other.getByText('Principles', { exact: true }).click();
  await panes.first().getByText('Updated while open').waitFor();
  assert(Math.abs(drift) < 3, `Text moved ${drift}px while opening the session Page`);
  await switchTo('Creative direction');
  await builder.command('/remote disconnect');
  const builderAgain = terminal(await builder.stopForResume());
  await builderAgain.command('/join');
  await builderAgain.notice(/Joined Companion dashboard/);
  await discussions.nth(1).waitFor();
  assert.equal(await draft.inputValue(), 'Think about the whole story');
  await b.command('/remote disconnect');
  const pass = await builderAgain.tool('read_workspace', { id: experiment, view: 'full' });
  assert.equal(pass.markdown, 'Try ten characters');
  await builderAgain.tool('update_workspace_page', {
    id: experiment,
    base: pass.base,
    markdown: 'Second pass',
  });
  // Keep this peer connected during the unrelated writer’s restart: the on-demand hub exits on last disconnect.
  console.log('PASS two conversations: independent drafts, shared edits, writer resume and original offline');
  assert.deepEqual(errors, []);
  await browser.close();
  browser = null;
  console.log(
    'PASS real conversation, two bound workspaces, desktop comparison, mobile return and preserved draft',
  );
  await a.command('/remote disconnect');
  const resumed = terminal(await a.stopForResume());
  await resumed.command('/join');
  await resumed.notice(/Joined Companion dashboard/);
  assert.equal((await resumed.tool('list_workspace')).workspace.name, 'Engineering');
  console.log('PASS real Pi: consent, independent writes, section updates and fresh process resume');
  await builderAgain.command('/remote disconnect');
  await resumed.command('/remote shutdown');
  await wait(() => !existsSync(root + '/pi-companion/hub.sock'), 'shutdown');
  for (const c of children)
    if (c.exitCode === null && c.signalCode === null) {
      const done = once(c, 'exit');
      c.kill();
      await done;
    }
  process.env.COMPANION_HOME = env.COMPANION_HOME;
  process.env.PI_COMPANION_PORT = await free();
  let invitation;
  phone = startPhone('127.0.0.1', {
    report: () => {},
    onInvitation: (text) => {
      invitation = text;
    },
    onClose: () => {},
    snapshot: () => ({ sessions: [], work: [] }),
    active: () => false,
  });
  await wait(() => invitation, 'pairing');
  browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome' });
  const p = await browser.newPage({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 } });
  p.setDefaultTimeout(4000);
  await p.goto('https://127.0.0.1:' + process.env.PI_COMPANION_PORT);
  await p.fill('#pin', invitation.match(/PIN: (\d{10})/)[1]);
  const click = (name) => p.getByRole('button', { name, exact: typeof name === 'string' }).click();
  await click('Pair this tab');
  for (const [name, area, topic, rule] of [
    [/Engineering/, /Ideas/, /WorkspacesA guide|Workspaces A guide/, 'Check the live entry point.'],
    [/Creative/, /Field guides/, /Characters/, 'Start with a secret.'],
  ]) {
    await click('Workspaces');
    await click(name);
    await click('Directory overview');
    await p.getByRole('button', { name: 'Full page' }).waitFor();
    await click('Back');
    await click(area);
    await click(topic);
    assert.equal(await p.getByText('The guide body').count(), 0);
    await click('Full page');
    await p.locator('#workspaceReader strong').filter({ hasText: 'The guide body' }).waitFor();
    assert.equal(await p.locator('#workspaceReader img').count(), 0);
    await p.getByText(/characters this visit/).waitFor();
    await click('Close workspaces');
    await click('Workspaces');
    await click(name);
    await click(/Principles/);
    await click('Sections');
    await click('Rule');
    await p.getByText(rule, { exact: true }).waitFor();
    assert.equal(await p.getByText('Unchanged').count(), 0);
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await click('Close workspaces');
  }
  console.log(
    'PASS both Pi processes stopped: paired mobile reader, two histories, summary, sections, full text',
  );
} finally {
  await browser?.close();
  phone?.stop();
  for (const c of children) c.kill();
  model.close();
  rmSync(root, { recursive: true, force: true });
}
