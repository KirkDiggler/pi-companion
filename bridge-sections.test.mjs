import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { request } from 'node:https';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

// Pi normally supplies typebox as a peer. This harness exercises bridge handlers
// directly, so a minimal schema builder stands in for Pi's schema construction.
registerHooks({ resolve(specifier, context, next) {
  if (specifier === 'typebox') return { url: 'data:text/javascript,export const Type=new Proxy({}, {get:(_,name)=>(...args)=>({name,args})})', shortCircuit: true };
  return next(specifier, context);
} });
const { default: bridge } = await import('./bridge.ts');

async function waitFor(fn, message) {
  for (let i = 0; i < 150; i++) { const result = fn(); if (result) return result; await sleep(40); }
  throw Error(`Timed out: ${message}`);
}
function http(origin, path, { method = 'GET', token, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(origin + path, { method, rejectUnauthorized: false, headers: {
      origin, 'content-type': 'text/plain', ...(token ? { authorization: `Bearer ${token}` } : {}),
    } }, (res) => {
      if (path.startsWith('/events')) return resolve(res);
      let text = ''; res.setEncoding('utf8'); res.on('data', chunk => text += chunk);
      res.on('end', () => resolve({ status: res.statusCode, text }));
    });
    req.on('error', reject); req.end(body);
  });
}
function lines(stream) {
  const events = []; let buffer = '';
  stream.setEncoding('utf8'); stream.on('data', chunk => {
    buffer += chunk; let at;
    while ((at = buffer.indexOf('\n')) >= 0) { events.push(JSON.parse(buffer.slice(0, at))); buffer = buffer.slice(at + 1); }
  });
  return events;
}

test('bridge permissions and real hub section routing, Page notifications and receipts', { timeout: 30000 }, async (t) => {
  const root = mkdtempSync('/tmp/pc-bridge-');
  const old = { HOME: process.env.HOME, XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR, COMPANION_HOME: process.env.COMPANION_HOME, PI_COMPANION_PORT: process.env.PI_COMPANION_PORT };
  const reserve = createServer(); reserve.listen(0, '127.0.0.1'); await once(reserve, 'listening');
  const port = reserve.address().port; await new Promise(resolve => reserve.close(resolve));
  Object.assign(process.env, { HOME: root, XDG_RUNTIME_DIR: root, COMPANION_HOME: root + '/pages', PI_COMPANION_PORT: String(port) });
  const hub = spawn(process.execPath, ['hub.mjs', '127.0.0.1'], { env: process.env, stdio: 'ignore' });
  t.after(async () => {
    hub.kill(); if (hub.exitCode === null && hub.signalCode === null) await once(hub, 'exit');
    for (const [key, value] of Object.entries(old)) value === undefined ? delete process.env[key] : process.env[key] = value;
    rmSync(root, { recursive: true, force: true });
  });
  const handlers = {}, tools = {}, commands = {}, notices = [];
  let active = [];
  const pi = {
    on: (name, fn) => { handlers[name] = fn; },
    registerTool: tool => { tools[tool.name] = tool; },
    registerCommand: (name, command) => { commands[name] = command; },
    registerFlag() {}, getActiveTools: () => active,
  };
  bridge(pi);
  const ctx = { cwd: root, isIdle: () => true, ui: { setStatus() {}, notify: text => notices.push(text) },
    sessionManager: { getSessionId: () => 'a'.repeat(36), getSessionName: () => 'Test', getHeader: () => ({}), getSessionDir: () => root, getBranch: () => [] } };
  const names = ['list_sections', 'get_section', 'update_section']; active = names;
  const prompt = (selected = active) => ({ systemPromptOptions: { sections: { companion_sections: 'stale' }, selectedTools: [...selected] } });
  const disconnected = prompt(); handlers.before_agent_start(disconnected, ctx);
  assert.deepEqual(disconnected.systemPromptOptions.selectedTools, []);
  assert.equal(disconnected.systemPromptOptions.sections.companion_sections, undefined);
  await assert.rejects(tools.get_section.execute('x', { index: 0 }, undefined, undefined, ctx), /No active/);
  // Await the listener before connecting, avoiding joinHub's detached auto-launch.
  await waitFor(() => { try { return process.getBuiltinModule('node:fs').existsSync(root + '/pi-companion/hub.sock'); } catch { return false; } }, 'hub socket');
  await commands.remote.handler('connect 127.0.0.1', ctx);
  const invitation = await waitFor(() => notices.find(s => s.includes('PIN:')), 'pair invitation');
  const origin = invitation.match(/https:\/\/[^/]+/)[0], pin = invitation.match(/PIN: (\d{10})/)[1];
  const pair = await http(origin, '/pair', { method: 'POST', body: pin }); assert.equal(pair.status, 200);
  const roster = await http(origin, '/events', { token: pair.text }); const rosterLines = lines(roster);
  const rosterEvent = await waitFor(() => rosterLines.find(e => e.sessions?.length), 'roster');
  const stream = await http(origin, '/events/' + rosterEvent.sessions[0].id, { token: pair.text }); const events = lines(stream);
  t.after(() => { roster.destroy(); stream.destroy(); handlers.session_shutdown({ reason: 'shutdown' }, ctx); });
  await waitFor(() => events.length, 'session stream');
  const connected = prompt(); handlers.before_agent_start(connected, ctx);
  assert.deepEqual(connected.systemPromptOptions.selectedTools, names);
  assert.match(connected.systemPromptOptions.sections.companion_sections, /get_section/);
  // Pi's previous unshared turn filtered the runtime loadout, but its base
  // prompt retains the explicitly configured selection for the next turn.
  active = [];
  const rejoined = prompt(names); handlers.before_agent_start(rejoined, ctx);
  assert.deepEqual(rejoined.systemPromptOptions.selectedTools, names);
  assert.match(rejoined.systemPromptOptions.sections.companion_sections, /get_section/);
  active = names;
  assert.match(connected.systemPromptOptions.sections.companion_sections, /list_sections.*optional/i);
  assert.match(tools.update_section.parameters.args[0].base.args[0].description, /get_section/);
  assert.doesNotMatch(tools.update_section.parameters.args[0].base.args[0].description, /new for an empty/i);
  active = [...names, 'read_page', 'update_page'];
  const both = prompt(); handlers.before_agent_start(both, ctx);
  assert.doesNotMatch(both.systemPromptOptions.sections.companion_page, /read_page then update_page before your final reply/);
  assert.doesNotMatch(both.systemPromptOptions.sections.companion_page, /Before editing, read_page without arguments/);
  assert.match(both.systemPromptOptions.sections.companion_page, /get_section/);
  active = ['get_section', 'update_section'];
  const withoutList = prompt(); withoutList.systemPromptOptions.sections.companion_page = 'stale';
  handlers.before_agent_start(withoutList, ctx);
  assert.match(withoutList.systemPromptOptions.sections.companion_sections, /get_section/);
  assert.doesNotMatch(withoutList.systemPromptOptions.sections.companion_sections, /list_sections/);
  assert.equal(withoutList.systemPromptOptions.sections.companion_page, undefined);
  active = ['list_sections', 'get_section']; const restricted = prompt(); handlers.before_agent_start(restricted, ctx);
  assert.equal(restricted.systemPromptOptions.sections.companion_sections, undefined);
  assert.deepEqual(restricted.systemPromptOptions.selectedTools, active);
  const fresh = { systemPromptOptions: { sections: {}, selectedTools: [] } }; handlers.before_agent_start(fresh, ctx);
  assert.deepEqual(fresh.systemPromptOptions.selectedTools, []);
  // Even a stale runtime loadout must not add tools the configured selection removed.
  active = names;
  const explicitlyRemoved = prompt(['list_sections', 'get_section']);
  handlers.before_agent_start(explicitlyRemoved, ctx);
  assert.deepEqual(explicitlyRemoved.systemPromptOptions.selectedTools, ['list_sections', 'get_section']);
  assert.equal(explicitlyRemoved.systemPromptOptions.sections.companion_sections, undefined);
  active = [...names, 'update_page'];
  const call = async (name, args, id = name) => {
    handlers.tool_execution_start({ type: 'tool_execution_start', toolName: name, toolCallId: id, args }, ctx);
    try { return JSON.parse((await tools[name].execute(id, args, undefined, undefined, ctx)).content[0].text); }
    finally { handlers.tool_execution_end({ type: 'tool_execution_end', toolCallId: id }, ctx); }
  };
  const page = await call('update_page', { base: 'new', markdown: '# Current\nold\n# Evidence\nprivate\n', summary: 'initial' });
  await waitFor(() => events.some(e => e.artifactChanged === 'page'), 'initial page broadcast'); events.length = 0;
  const listing = await call('list_sections', {}); assert.equal(listing.sections.length, 2);
  assert(!JSON.stringify(listing).includes('private'));
  const section = await call('get_section', { name: 'Current' }); assert(section.base.startsWith(`${page.base}:0:`));
  const changed = await call('update_section', { name: 'Current', base: section.base, markdown: 'new\n', summary: 'update' });
  assert.equal(changed.changed, true);
  await waitFor(() => events.some(e => e.artifactChanged === 'page'), 'section page broadcast');
  assert(!events.some(e => e.artifactChanged === 'map'));
  await waitFor(() => events.some(e => e.activity?.latest === 'Page updated'), 'Page activity receipt');
  events.length = 0;
  const same = await call('update_section', { name: 'Current', base: changed.base, markdown: 'new\n', summary: 'same' });
  assert.equal(same.changed, false);
  await assert.rejects(call('update_section', { name: 'Current', base: section.base, markdown: 'wrong\n', summary: 'stale' }), /get_section/);
  await sleep(100); assert(!events.some(e => e.artifactChanged));
  const doc = await http(origin, '/artifact/' + rosterEvent.sessions[0].id, { token: pair.text });
  assert.equal(JSON.parse(doc.text).text, '# Current\nnew\n# Evidence\nprivate\n');
});
