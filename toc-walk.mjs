// End-to-end local Companion walk. Two real Pi terminals and the real hub/bridge;
// provider responses and all content are synthetic. No browser or personal Pi state.
import { createServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';

const root = mkdtempSync(join(tmpdir(), 'pc-toc-walk-'));
const bridge = resolve('bridge.ts'), hubFile = resolve('hub.mjs');
const secret = 'SYNTHETIC-SOURCE-CHAT-ONLY';
const hidden = 'SYNTHETIC-UNRELATED-BODY';
const page = `# Engine Events Page\nSynthetic event log.\n# Cooling\n${hidden}\n# Ignition\nEvent E-42: ignition nominal.\n# Diagnostics\nSynthetic diagnostics.\n`;
const body = 'Event E-42: ignition nominal.\n';
const requests = { source: [], reader: [] };
const pitches = { initial: 'Engine start events and diagnostics.', revised: 'Which events explain a failed start?', cleared: '' };
let expectedPitch = '';
let phase = '', phaseStep = 0, selected, listingSource, outlineRevision, headingIndex;
let providerFailure;
const uuid = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';

const model = createServer(async (req, res) => {
  const route = req.url?.split('/')[1];
  if (!Object.hasOwn(requests, route)) { res.writeHead(404); res.end(); return; }
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const input = JSON.parse(raw);
  requests[route].push(input);
  const lastMessage = input.messages.at(-1);
  let last = lastMessage?.content;
  if (Array.isArray(last)) last = last.map((part) => part.text || '').join('');
  const result = () => JSON.parse(last);
  const keys = (object, expected) => assert.deepEqual(Object.keys(object).sort(), [...expected].sort());
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const push = (delta, finish_reason = null) => res.write('data: ' + JSON.stringify({
    id: 'toc', object: 'chat.completion.chunk', created: 1, model: 'demo',
    choices: [{ index: 0, delta, finish_reason }],
  }) + '\n\n');
  try {
    let name, args;
    if (phase === 'create' && route === 'source') {
      if (phaseStep === 0) {
        name = 'update_page'; args = { base: 'new', markdown: page, summary: 'Synthetic events' };
      } else assert.equal(result().changed, true);
    } else if (Object.hasOwn(pitches, phase) && route === 'source') {
      if (phaseStep === 0) {
        assert(input.tools.some(t => t.function.name === 'set_session_pitch'), 'pitch tool missing');
        name = 'set_session_pitch'; args = { pitch: pitches[phase] };
      } else assert(!/error|unknown tool|not available/i.test(last));
    } else if (phase.startsWith('roster') && route === 'reader') {
      if (phaseStep === 0) { name = 'list_sessions'; args = {}; }
      else assert.deepEqual(result().sessions, [{ source: listingSource, name: 'Engine Events', pitch: expectedPitch }]);
    } else if (phase === 'browse' && route === 'reader') {
      if (phaseStep === 0) { name = 'list_sessions'; args = {}; }
      else if (phaseStep === 1) {
        const sessions = result().sessions;
        assert.equal(sessions.length, 1);
        assert.equal(sessions[0].name, 'Engine Events');
        assert.match(sessions[0].source, new RegExp(`^${uuid}$`));
        assert.equal(sessions[0].pitch, pitches.initial);
        listingSource = sessions[0].source;
        name = 'list_sections'; args = { source: listingSource };
      } else if (phaseStep === 2) {
        const outline = result();
        keys(outline, ['source', 'revision', 'sections']);
        for (const item of outline.sections) keys(item, ['index', 'name', 'level']);
        assert.equal(outline.source, listingSource); assert.match(outline.revision, /^[a-f0-9]{40}$/);
        assert(!Object.hasOwn(outline, 'base'));
        assert(!JSON.stringify(outline).includes(hidden)); assert(!JSON.stringify(outline).includes(body));
        const heading = outline.sections.find((item) => item.name === 'Ignition');
        assert(heading && Number.isSafeInteger(heading.index));
        headingIndex = heading.index; outlineRevision = outline.revision;
        name = 'get_section'; args = { source: outline.source, index: headingIndex, revision: outlineRevision };
      } else if (phaseStep === 3) {
        selected = result();
        keys(selected, ['source', 'revision', 'index', 'name', 'level', 'markdown']);
        assert.equal(selected.source, listingSource); assert.equal(selected.revision, outlineRevision);
        assert.equal(selected.name, 'Ignition'); assert.equal(selected.markdown, body);
        assert.equal(selected.index, headingIndex); assert(!Object.hasOwn(selected, 'base'));
        name = 'get_section'; args = { source: listingSource, name: 'Ignition' };
      } else if (phaseStep === 4) {
        const direct = result();
        keys(direct, ['source', 'revision', 'index', 'name', 'level', 'markdown']);
        assert.equal(direct.source, selected.source); assert.equal(direct.revision, selected.revision);
        assert.equal(direct.name, selected.name); assert.equal(direct.index, selected.index);
        assert.equal(direct.markdown, selected.markdown); assert(!Object.hasOwn(direct, 'base'));
        name = 'get_section'; args = { source: listingSource, index: headingIndex, revision: '0'.repeat(40) };
      } else {
        assert.match(last, /stale|changed|revision|current/i);
        assert(!last.includes(body)); assert(!last.includes(hidden));
      }
    } else if (phase === 'disconnected' && route === 'reader') {
      if (phaseStep === 0) { name = 'list_sessions'; args = {}; }
      else if (phaseStep === 1) {
        assert.deepEqual(result().sessions, []);
        name = 'get_section'; args = { source: listingSource, name: 'Ignition' };
      } else {
        assert.match(last, /unauthori[sz]ed|forbidden|denied|access|not found|unknown|disconnected|not connected|not shared|unavailable|not available|no longer/i);
        assert(!last.includes(body)); assert(!last.includes(hidden));
      }
    } else throw Error(`Unexpected provider request: ${route} during ${phase}`);
    if (name) {
      push({ role: 'assistant', tool_calls: [{ index: 0, id: `${phase}-${phaseStep}`,
        type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
      push({}, 'tool_calls');
    } else {
      push({ role: 'assistant', content: `TOC ${phase.toUpperCase()} COMPLETE` });
      push({}, 'stop');
    }
    phaseStep++;
  } catch (error) {
    providerFailure = error;
    push({ role: 'assistant', content: 'TOC WALK PROVIDER FAILURE' }); push({}, 'stop');
  }
  res.end('data: [DONE]\n\n');
});
await new Promise((done) => model.listen(0, '127.0.0.1', done));
const reserve = createTcpServer();
await new Promise((done) => reserve.listen(0, '127.0.0.1', done));
const port = reserve.address().port;
await new Promise((done) => reserve.close(done));
const runtime = join(root, 'runtime'); mkdirSync(runtime, { mode: 0o700 });
const hubHome = join(root, 'hub'); mkdirSync(hubHome);
const envBase = { PATH: process.env.PATH, HOME: hubHome, XDG_CONFIG_HOME: join(root, 'config'),
  XDG_DATA_HOME: join(root, 'data'), XDG_CACHE_HOME: join(root, 'cache'), XDG_RUNTIME_DIR: runtime,
  PI_OFFLINE: '1', COMPANION_HOME: join(root, 'pages'), PI_COMPANION_PORT: String(port), TERM: 'xterm-256color' };
const hub = spawn(process.execPath, [hubFile, '127.0.0.1'], { cwd: root, env: envBase, stdio: ['ignore', 'ignore', 'pipe'] });
let hubError = ''; hub.stderr.on('data', (b) => { hubError += b; });
const terminals = [];
function terminal(role, name) {
  const home = join(root, role), agent = join(home, 'agent'), sessions = join(home, 'sessions');
  mkdirSync(agent, { recursive: true }); mkdirSync(sessions);
  writeFileSync(join(agent, 'models.json'), JSON.stringify({ providers: { sample: {
    baseUrl: `http://127.0.0.1:${model.address().port}/${role}/v1`, api: 'openai-completions', apiKey: 'dummy',
    models: [{ id: 'demo', input: ['text'] }],
  } } }));
  // All interpolated paths are locally constructed and names are fixed literals.
  const command = `stty rows 48 cols 180; exec pi --agent-dir '${agent}' --session-dir '${sessions}' --offline --no-approve --no-context-files --no-mcp --no-skills --no-prompt-templates --no-builtin-tools --no-extensions --name '${name}' --model sample/demo -e '${bridge}' --tui-mode regular`;
  const child = spawn('script', ['-qefc', command, '/dev/null'], { cwd: root, detached: true,
    env: { ...envBase, HOME: home, XDG_CONFIG_HOME: join(home, 'config'), XDG_DATA_HOME: join(home, 'data'),
      XDG_CACHE_HOME: join(home, 'cache'), PI_CODING_AGENT_DIR: agent }, stdio: ['pipe', 'pipe', 'pipe'] });
  const term = { child, sessions, output: '', error: '' }; terminals.push(term);
  child.stdout.on('data', (b) => { term.output += b.toString().replace(/\x1b\[[0-9;?<>:]*[a-zA-Z]/g, ''); });
  child.stderr.on('data', (b) => { term.error += b; });
  return term;
}
async function waitFor(term, pattern, start = 0, timeout = 15000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    if (providerFailure) throw providerFailure;
    const match = term.output.slice(start).match(pattern);
    if (match) return match;
    if (term.child.exitCode !== null || term.child.signalCode !== null)
      throw Error('Pi terminal exited: ' + term.error);
    if (hub.exitCode !== null || hub.signalCode !== null) throw Error('Hub exited: ' + hubError);
    await sleep(100);
  }
  throw Error(`Missing ${pattern}; terminal tail: ${term.output.slice(-900).replace(/PIN:\s*\d{10}/g, 'PIN: [redacted]')}`);
}
async function submit(term, text) {
  term.child.stdin.write(text); await sleep(200);
  const start = term.output.length;
  term.child.stdin.write('\r'); await sleep(150);
  return start;
}
function sessionMessages(term) {
  const files = readdirSync(term.sessions).filter((name) => name.endsWith('.jsonl'));
  assert.equal(files.length, 1, 'expected one isolated source session file');
  return readFileSync(join(term.sessions, files[0]), 'utf8').split('\n').filter(Boolean)
    .map((line) => JSON.parse(line)).filter((entry) => entry.type === 'message');
}
async function runPhase(term, label, prompt, expectedSteps) {
  phase = label; phaseStep = 0;
  const start = await submit(term, prompt);
  await waitFor(term, new RegExp(`TOC ${label.toUpperCase()} COMPLETE`), start);
  assert.equal(phaseStep, expectedSteps);
  if (providerFailure) throw providerFailure;
}
try {
  const source = terminal('source', 'Engine Events');
  const reader = terminal('reader', 'Event Reader');
  await sleep(2500);
  let start = await submit(source, '/remote connect 127.0.0.1');
  await waitFor(source, /PIN:\s*\d{10}/, start);
  start = await submit(reader, '/remote connect 127.0.0.1');
  await waitFor(reader, /Connected to Companion|Joined Companion dashboard/, start);
  await runPhase(source, 'create', `Create the synthetic Page. ${secret}`, 2);

  await runPhase(source, 'initial', 'Describe this session for other leads.', 2);
  let sourceRequests = requests.source.length;
  let sourceMessages = sessionMessages(source);
  assert(sourceMessages.length > 0, 'expected source Page creation messages');
  assert.equal(source.child.exitCode, null); assert.equal(reader.child.exitCode, null);
  await runPhase(reader, 'browse', 'Browse the synthetic Engine Events Page, then get the known section directly.', 6);
  assert.equal(requests.source.length, sourceRequests, 'reader access triggered a source provider request');
  assert.deepEqual(sessionMessages(source), sourceMessages);
  for (const label of ['revised', 'cleared']) {
    expectedPitch = pitches[label];
    await runPhase(source, label, `Set the ${label} description.`, 2);
    sourceRequests = requests.source.length;
    sourceMessages = sessionMessages(source);
    await runPhase(reader, `roster-${label}`, `Check the ${label} description.`, 2);
    assert.equal(requests.source.length, sourceRequests);
    assert.deepEqual(sessionMessages(source), sourceMessages);
  }
  start = await submit(source, '/remote disconnect');
  await waitFor(source, /Companion disconnected/, start);
  await sleep(300); // Let the hub observe the closed source socket before the next read.
  await runPhase(reader, 'disconnected', 'Check the disconnected synthetic Page.', 3);
  assert.equal(requests.source.length, sourceRequests, 'disconnected read triggered a source provider request');
  assert.deepEqual(sessionMessages(source), sourceMessages, 'reader accesses changed the source session messages');
  assert.equal(source.child.exitCode, null); assert.equal(source.child.signalCode, null);
  const readerPayload = JSON.stringify(requests.reader);
  assert(!readerPayload.includes(secret)); assert(!readerPayload.includes('TOC CREATE COMPLETE'));
  assert(!readerPayload.includes(hidden));
  assert(!readerPayload.includes('Synthetic diagnostics.'));
  console.log(JSON.stringify({ pass: true, sourceProviderRequestsDuringReads: requests.source.length - sourceRequests,
    readerProviderRequests: requests.reader.length, directCalls: 1, browseCalls: 3,
    tests: ['lead sets, revises and clears pitch', 'connected-session listing', 'browse via returned source and pinned outline', 'direct versus pinned outline read', 'no foreign base, chat or unrelated body', 'stale revision rejected', 'disconnection'],
    limits: 'Real Pi terminals, bridge and hub; scripted loopback provider, synthetic data, no browser.' }, null, 2));
} finally {
  for (const term of terminals) {
    try { process.kill(-term.child.pid, 'SIGTERM'); } catch {}
  }
  hub.kill('SIGTERM');
  model.closeAllConnections();
  await new Promise((done) => model.close(done));
  await sleep(300);
  rmSync(root, { recursive: true, force: true });
}
