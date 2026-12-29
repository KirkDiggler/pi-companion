// Exercise the current Git revision, not a cached extension or the public default branch.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { connect } from 'node:tls';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import sharp from 'sharp';

const root = mkdtempSync('/tmp/pi-host-');
const children = [];
let photoId;
let browser;
const release = JSON.parse(readFileSync('package.json')).version;
const model = createServer(async (req, res) => {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const { messages } = JSON.parse(raw);
  const content = messages.at(-1).content;
  const image =
    Array.isArray(content) &&
    content.some((c) => c.type === 'image_url' && c.image_url.url.startsWith('data:image/'));
  const publish = messages.at(-1).role === 'user' && JSON.stringify(content).includes('Publish a page');
  const delta = publish
    ? {
        role: 'assistant',
        tool_calls: [
          {
            index: 0,
            id: 'call_publish',
            type: 'function',
            function: {
              name: 'update_page',
              arguments: JSON.stringify({
                base: 'new',
                markdown: [
                  '# Portable session',
                  `![Blue sample](companion:${photoId})`,
                  `\`![Code sample](companion:${photoId})\``,
                  '![External](https://example.invalid/tracker.png)',
                  '![Missing](companion:00000000-0000-4000-8000-000000000000)',
                  '![Path](companion:../../secret)',
                ].join('\n\n'),
                summary: 'Host walk',
              }),
            },
          },
        ],
      }
    : { role: 'assistant', content: image ? 'Photo received' : 'Message received' };
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  for (const choice of [
    { delta, finish_reason: null },
    { delta: {}, finish_reason: publish ? 'tool_calls' : 'stop' },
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
async function wait(fn, what) {
  for (let i = 0; i < 200; i++) {
    const result = fn();
    if (result) return result;
    await sleep(75);
  }
  throw Error('Timeout: ' + what);
}
const agent = root + '/agent';
const env = {
  HOME: root,
  PATH: process.env.PATH,
  USER: process.env.USER,
  PI_CODING_AGENT_DIR: agent,
  XDG_RUNTIME_DIR: root,
  PI_OFFLINE: '1',
  COMPANION_HOME: root + '/pages',
  npm_config_cache: process.env.npm_config_cache || process.env.HOME + '/.npm',
  npm_config_ignore_scripts: 'true',
  npm_config_audit: 'false',
  GIT_TERMINAL_PROMPT: '0',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: root + '/gitconfig',
};
function terminal() {
  const child = spawn(
    'pi',
    [
      '--mode',
      'rpc',
      '--offline',
      '--no-session',
      '--no-approve',
      '--no-context-files',
      '--no-mcp',
      '--no-skills',
      '--no-prompt-templates',
      '--no-builtin-tools',
      '--model',
      'sample/demo',
    ],
    { cwd: root, env, stdio: ['pipe', 'pipe', 'inherit'] },
  );
  children.push(child);
  const events = [];
  createInterface({ input: child.stdout }).on('line', (line) => {
    const event = JSON.parse(line);
    if (event.type === 'response' || event.method === 'notify') events.push(event);
  });
  let seq = 0;
  return {
    notice: (re) =>
      wait(() => events.find((e) => e.method === 'notify' && re.test(e.message))?.message, re.source),
    async command(message) {
      const id = String(++seq);
      child.stdin.write(JSON.stringify({ id, type: 'prompt', message }) + '\n');
      const reply = await wait(() => events.find((e) => e.type === 'response' && e.id === id), message);
      assert.equal(reply.data?.disposition, 'handled', `Pi did not handle ${message}`);
    },
  };
}
try {
  mkdirSync(agent);
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  const head = git('rev-parse', 'HEAD');
  git('clone', '--quiet', '--no-local', '--bare', '.', root + '/source.git');
  git('--git-dir', root + '/source.git', 'update-ref', 'refs/heads/fixture', head);
  git('--git-dir', root + '/source.git', 'symbolic-ref', 'HEAD', 'refs/heads/fixture');
  // Serve the exact checkout to Pi's regular Git installer with no GitHub credential.
  writeFileSync(
    env.GIT_CONFIG_GLOBAL,
    `[url "${pathToFileURL(root + '/source.git').href}"]\n  insteadOf = https://github.com/example/pi-companion.git\n  insteadOf = https://github.com/example/pi-companion\n`,
  );
  execFileSync('pi', ['install', 'git:github.com/example/pi-companion'], {
    cwd: root,
    env,
    stdio: 'inherit',
    timeout: 120000,
  });
  const installed = agent + '/git/github.com/example/pi-companion';
  assert.equal(git('-C', installed, 'rev-parse', 'HEAD'), head);
  console.log('PASS isolated Git installation at ' + head.slice(0, 8));
  model.listen(0, '127.0.0.1');
  await once(model, 'listening');
  writeFileSync(
    agent + '/models.json',
    JSON.stringify({
      providers: {
        sample: {
          baseUrl: `http://127.0.0.1:${model.address().port}/v1`,
          api: 'openai-completions',
          apiKey: 'fixture',
          models: [{ id: 'demo', input: ['text', 'image'] }],
        },
      },
    }),
  );
  const reserve = createServer();
  reserve.listen(0, '127.0.0.1');
  await once(reserve, 'listening');
  env.PI_COMPANION_PORT = String(reserve.address().port);
  await new Promise((resolve) => reserve.close(resolve));
  const a = terminal(),
    b = terminal();
  for (const t of [a, b]) {
    await t.command('/remote version');
    await t.notice(new RegExp('Pi Companion ' + release.replaceAll('.', '\\.')));
  }
  await b.command('/join');
  await b.notice(/No Companion dashboard/);
  assert(!existsSync(root + '/pi-companion/hub.sock'));
  await a.command('/remote connect');
  const notice = await a.notice(/PIN: /);
  const url = `https://127.0.0.1:${env.PI_COMPANION_PORT}/`;
  assert(notice.includes(url));
  const socket = connect({
    host: '127.0.0.1',
    port: Number(env.PI_COMPANION_PORT),
    rejectUnauthorized: false,
  });
  await once(socket, 'secureConnect');
  assert(notice.includes(socket.getPeerCertificate().fingerprint256));
  socket.end();
  browser = await chromium.launch({
    executablePath:
      process.env.CHROME ||
      (process.platform === 'darwin'
        ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
        : '/usr/bin/google-chrome'),
  });
  const page = await browser.newPage({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 820 } });
  page.setDefaultTimeout(12000);
  assert.equal((await page.request.get(url + 'events')).status(), 401);
  await page.goto(url);
  await page.fill('#pin', notice.match(/PIN: (\d{10})/)[1]);
  await page.click('#pair button[type=submit]');
  const cards = page.locator('.session');
  await cards.first().waitFor();
  assert.equal(await cards.count(), 1);
  await b.command('/join');
  await cards.nth(1).waitFor();
  await a.command('/remote status');
  await a.notice(/2 sessions/);
  console.log('PASS two opted-in Pi sessions, HTTPS fingerprint and PIN pairing');
  await cards.first().click();
  await page.fill('#composer textarea', 'Hello');
  await page.click('#composer button');
  await page.getByText('Message received', { exact: true }).waitFor();
  const png = await sharp({ create: { width: 40, height: 40, channels: 3, background: 'blue' } })
    .png()
    .toBuffer();
  await page.setInputFiles('#galleryFile', { name: 'test.png', mimeType: 'image/png', buffer: png });
  await page.click('#composer button');
  await page.getByText('Photo received', { exact: true }).waitFor();
  await page.locator('main article.user img').waitFor();
  photoId = (await page.locator('main .photo').getAttribute('data-source')).split('/').pop();
  await page.fill('#composer textarea', 'Publish a page');
  await page.click('#composer button');
  await page.click('#openArtifact');
  await page.locator('#document').getByText('Portable session', { exact: true }).waitFor();
  const preview = page.locator('#document .photo img[alt="Blue sample"]');
  await preview.waitFor();
  assert.equal(await preview.evaluate((img) => img.naturalWidth), 40);
  await page.locator('#document').getByText('Image unavailable').waitFor();
  await page.locator('#document').getByText('Missing', { exact: true }).waitFor();
  assert.equal(await page.locator('#document .photo').count(), 2);
  assert.equal(await page.locator('#document img').count(), 1);
  assert.match(await page.locator('#document code').innerText(), /Code sample/);
  await preview.click();
  await page.locator('#imageViewer[open] img').waitFor();
  await page.locator('#imageViewer button').click();
  await page.click('#backChat');
  await page.locator('main .photo img').waitFor();
  await page.click('#openArtifact');
  await preview.waitFor();
  await page.reload();
  await preview.waitFor();
  console.log(
    'PASS Page attachment, missing fallback, no external or code images, viewer and reload',
  );
  await b.command('/remote disconnect');
  await a.command('/remote status');
  await a.notice(/connected · 1 session · paired/);
  await a.command('/remote shutdown');
  await wait(() => !existsSync(root + '/pi-companion/hub.sock'), 'socket cleanup');
  console.log('PASS chat, photo, live Page publication, disconnect and shutdown');
} finally {
  for (const child of children) child.kill('SIGTERM');
  await browser?.close();
  model.closeAllConnections();
  model.close();
  await sleep(300);
  rmSync(root, { recursive: true, force: true });
}
