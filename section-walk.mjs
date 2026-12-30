// Disposable local Pi and scripted provider; no browser, installation or personal Pi state.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';

const root = mkdtempSync('/tmp/pc-pi-walk-');
const agent = root + '/agent';
mkdirSync(agent);
let step = 0;
const prompts = [];
const model = createServer(async (req, res) => {
  let data = '';
  for await (const chunk of req) data += chunk;
  const input = JSON.parse(data);
  prompts.push(input);
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const push = (delta, finish_reason = null) => res.write('data: ' + JSON.stringify({
    id: 'demo', object: 'chat.completion.chunk', created: 1, model: 'demo',
    choices: [{ index: 0, delta, finish_reason }],
  }) + '\n\n');
  const result = () => {
    let content = input.messages.at(-1).content;
    if (Array.isArray(content)) content = content.map((part) => part.text || '').join('');
    return JSON.parse(content);
  };
  try {
    let name, args;
    if (step === 0) {
      name = 'update_page';
      args = { base: 'new', markdown: '# Current\nold\n# Evidence\nprivate\n', summary: 'initial' };
    } else if (step === 1) {
      name = 'list_sections'; args = {};
    } else if (step === 2) {
      name = 'get_section'; args = { name: 'Current' };
    } else if (step === 3) {
      name = 'update_section';
      args = { name: 'Current', base: result().base, markdown: 'updated\n', summary: 'section' };
    } else {
      assert.equal(result().changed, true);
    }
    if (name) {
      push({ role: 'assistant', tool_calls: [{
        index: 0, id: 'c' + step, type: 'function', function: { name, arguments: JSON.stringify(args) },
      }] });
      push({}, 'tool_calls');
    } else {
      push({ role: 'assistant', content: 'SECTION WALK COMPLETE' });
      push({}, 'stop');
    }
    step++;
  } catch (error) {
    console.error('Scripted provider error:', error);
    push({ role: 'assistant', content: 'SECTION WALK ERROR' });
    push({}, 'stop');
  }
  res.end('data: [DONE]\n\n');
});
await new Promise((resolve) => model.listen(0, '127.0.0.1', resolve));
writeFileSync(agent + '/models.json', JSON.stringify({ providers: { sample: {
  baseUrl: `http://127.0.0.1:${model.address().port}/v1`, api: 'openai-completions', apiKey: 'dummy',
  models: [{ id: 'demo', input: ['text'] }],
} } }));
const reserve = createServer();
await new Promise((resolve) => reserve.listen(0, '127.0.0.1', resolve));
const port = reserve.address().port;
await new Promise((resolve) => reserve.close(resolve));
const env = { ...process.env, HOME: root, PI_CODING_AGENT_DIR: agent, PI_OFFLINE: '1',
  XDG_RUNTIME_DIR: root, COMPANION_HOME: root + '/pages', PI_COMPANION_PORT: String(port), TERM: 'xterm-256color' };
const hub = spawn(process.execPath, [process.cwd() + '/hub.mjs', '127.0.0.1'], { env, stdio: 'ignore' });
const bridge = process.cwd() + '/bridge.ts';
const child = spawn('script', ['-qefc',
  `stty rows 48 cols 180; exec pi --agent-dir '${agent}' --offline --no-session --no-approve --no-context-files --no-mcp --no-skills --no-prompt-templates --no-builtin-tools --no-extensions --model sample/demo -e '${bridge}' --tui-mode regular`,
  '/dev/null',
], { env });
let output = '';
child.stdout.on('data', (buffer) => output += buffer.toString().replace(/\x1b\[[0-9;?<>:]*[a-zA-Z]/g, ''));
async function wait(pattern) {
  for (let i = 0; i < 150; i++) {
    if (pattern.test(output)) return;
    await sleep(100);
  }
  throw Error('Missing ' + pattern + ' ' + output.slice(-3000).replace(/PIN:.*/g, ''));
}
async function type(text) {
  child.stdin.write(text); await sleep(150); child.stdin.write('\r'); await sleep(300);
}
try {
  await sleep(2500);
  await type('/remote connect 127.0.0.1');
  await wait(/PIN: \d{10}/);
  await type('run sections');
  await wait(/SECTION WALK COMPLETE/);
  assert.equal(step, 5);
  const tools = prompts[0].tools.map((tool) => tool.function.name);
  for (const name of ['list_sections', 'get_section', 'update_section']) assert(tools.includes(name));
  assert.match(JSON.stringify(prompts[0].messages), /localized Page edit/);
  console.log('PASS disposable Pi scripted provider: page, list, get, update, prompt and tool visibility');
  await type('/remote shutdown');
} finally {
  child.kill('SIGTERM');
  hub.kill('SIGTERM');
  model.closeAllConnections();
  await new Promise((resolve) => model.close(resolve));
  await sleep(300);
  rmSync(root, { recursive: true, force: true });
}
