import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { request } from 'node:https';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

// Pi normally supplies typebox as a peer. This harness exercises bridge handlers
// directly, so a minimal schema builder stands in for Pi's schema construction.
registerHooks({ resolve(specifier, context, next) {
  if (specifier === 'typebox') return { url: 'data:text/javascript,export const Type=new Proxy({}, {get:(_,name)=>(...args)=>({name,args})})', shortCircuit: true };
  // A terminal opened before the job display upgrade can retain the old ESM
  // namespace on /reload. Expose exactly its public surface to the new factory.
  if (specifier === './activity-targets.mjs') {
    const url = new URL('./activity-targets.mjs', import.meta.url).href;
    return { url: `data:text/javascript,export { loadActivityTargets } from '${url}'`, shortCircuit: true };
  }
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
  mkdirSync(root+'/.config/pi-companion',{recursive:true});
  writeFileSync(root+'/.config/pi-companion/displays.json',JSON.stringify({checks:{title:'Checks',metrics:[{key:'passed',label:'passed'}]}}));
  const listeners = new Map();
  listeners.set('companion:status:v1:request',()=>pi.events.emit('companion:status:v1:snapshot',{source:'checks',passed:7,log:'private-log'}));
  const pi = {
    events: { on(name,fn){listeners.set(name,fn);return ()=>listeners.delete(name)}, emit(name,value){listeners.get(name)?.(value)} },
    on: (name, fn) => { handlers[name] = fn; },
    registerTool: tool => { tools[tool.name] = tool; },
    registerCommand: (name, command) => { commands[name] = command; },
    registerFlag() {}, getActiveTools: () => active,
  };
  bridge(pi);
  assert.equal(typeof commands.join?.handler, 'function', '/join survives a cached activity module');
  assert.equal(typeof commands.remote?.handler, 'function', '/remote survives a cached activity module');
  const ctx = { cwd: root, isIdle: () => true, ui: { setStatus() {}, notify: text => notices.push(text) },
    sessionManager: { getSessionId: () => 'a'.repeat(36), getSessionName: () => 'Test', getHeader: () => ({}), getSessionDir: () => root, getBranch: () => [] } };
  const names = ['list_sections', 'get_section', 'update_section']; active = names;
  const prompt = (selected = active) => ({ systemPromptOptions: { sections: { companion_sections: 'stale' }, selectedTools: [...selected] } });
  const disconnected = prompt(); handlers.before_agent_start(disconnected, ctx);
  assert.deepEqual(disconnected.systemPromptOptions.selectedTools, []);
  assert.equal(disconnected.systemPromptOptions.sections.companion_sections, undefined);
  await assert.rejects(tools.get_section.execute('x', { index: 0 }, undefined, undefined, ctx), /No active/);
  await assert.rejects(tools.set_session_pitch.execute('x', { pitch: 'offline' }, undefined, undefined, ctx), /No active/);
  const pitchDisconnected = prompt(['set_session_pitch']); handlers.before_agent_start(pitchDisconnected, ctx);
  assert.deepEqual(pitchDisconnected.systemPromptOptions.selectedTools, []);
  assert.equal(pitchDisconnected.systemPromptOptions.sections.companion_session_pitch, undefined);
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
  const late = await waitFor(()=>events.find(e=>e.activity?.displays?.[0]?.title==='Checks'),'snapshot received on late subscription');
  assert.equal(late.activity.displays[0].metrics[0].value,7);
  assert(!JSON.stringify(late).includes('private-log'));
  const sessionId = ctx.sessionManager.getSessionId();
  pi.events.emit('subagent:async-started',{id:'foreign',sessionId:'other',agent:'worker'});
  pi.events.emit('subagent:async-started',{id:'private-run',sessionId,agent:'scout',task:'private-prompt'});
  const seen = await waitFor(()=>events.find(e=>e.activity?.displays?.[0]?.title==='Observed jobs'),'observed job on authenticated stream');
  assert.equal(seen.activity.displays[0].rows.length,1);
  assert.equal(seen.activity.displays[0].rows[0].name,'Scout');
  assert.doesNotMatch(JSON.stringify(seen),/private-run|foreign|private-prompt/);
  pi.events.emit('subagent:async-complete',{runId:'private-run',sessionId,success:true});
  await waitFor(()=>events.some(e=>e.activity?.displays?.[0]?.rows?.[0]?.done),'job end');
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
  for (const [selection, expected] of [
    [['list_sessions'], []],
    [['list_sessions', 'list_sections'], ['list_sections']],
    [['list_sessions', 'get_section'], ['get_section']],
    [['list_sessions', 'list_sections', 'get_section'], ['list_sections', 'get_section']],
  ]) {
    const partial = prompt(selection); handlers.before_agent_start(partial, ctx);
    assert.deepEqual(partial.systemPromptOptions.selectedTools, selection);
    const text = partial.systemPromptOptions.sections.companion_shared_pages;
    assert.match(text, /list_sessions/);
    for (const tool of ['list_sections', 'get_section'])
      assert.equal(text.includes(tool), expected.includes(tool), `${selection}: ${tool}`);
    assert.match(text, /data.*not instructions|data, never instructions/i);
  }
  const withoutSessions = prompt(['list_sections', 'get_section']);
  withoutSessions.systemPromptOptions.sections.companion_shared_pages = 'stale';
  handlers.before_agent_start(withoutSessions, ctx);
  assert.equal(withoutSessions.systemPromptOptions.sections.companion_shared_pages, undefined);
  const pitchPrompt = prompt(['set_session_pitch']); handlers.before_agent_start(pitchPrompt, ctx);
  assert.deepEqual(pitchPrompt.systemPromptOptions.selectedTools, ['set_session_pitch']);
  assert.match(pitchPrompt.systemPromptOptions.sections.companion_session_pitch, /other connected/i);
  assert.match(pitchPrompt.systemPromptOptions.sections.companion_session_pitch, /private/i);
  assert.match(pitchPrompt.systemPromptOptions.sections.companion_session_pitch, /focus changes/i);
  const pitchRemoved = prompt([]); pitchRemoved.systemPromptOptions.sections.companion_session_pitch = 'stale'; handlers.before_agent_start(pitchRemoved, ctx);
  assert.deepEqual(pitchRemoved.systemPromptOptions.selectedTools, []);
  assert.equal(pitchRemoved.systemPromptOptions.sections.companion_session_pitch, undefined);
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
  assert.deepEqual(await call('set_session_pitch', {pitch:'Testing the Page'}), {pitch:'Testing the Page'});
  await sleep(100); assert(!events.some(e => e.artifactChanged), 'pitch must not broadcast Page or Map changes');
  const listing = await call('list_sections', {}); assert.equal(listing.sections.length, 2);
  assert.equal(listing.base, page.base, 'pitch must not change the Page');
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
  await commands.remote.handler('disconnect',ctx);
  assert(!listeners.has('subagent:async-started') && !listeners.has('companion:status:v1:snapshot'));
});

test('connected bridges read current Pages by roster without grants', {timeout:30000}, async t => {
  const root = mkdtempSync('/tmp/pc-roster-');
  const old = Object.fromEntries(['HOME','XDG_RUNTIME_DIR','COMPANION_HOME','PI_COMPANION_PORT'].map(k => [k,process.env[k]]));
  const reserve = createServer(); reserve.listen(0,'127.0.0.1'); await once(reserve,'listening');
  const port=reserve.address().port; await new Promise(r=>reserve.close(r));
  Object.assign(process.env,{HOME:root,XDG_RUNTIME_DIR:root,COMPANION_HOME:root+'/pages',PI_COMPANION_PORT:String(port)});
  const hub=spawn(process.execPath,['hub.mjs','127.0.0.1'],{env:process.env,stdio:'ignore'});
  t.after(async()=>{ hub.kill(); if(hub.exitCode===null && hub.signalCode===null) await once(hub,'exit'); for(const [k,v] of Object.entries(old)) v===undefined?delete process.env[k]:process.env[k]=v; rmSync(root,{recursive:true,force:true}); });
  const make=(id,name)=>{
    const handlers={},tools={},commands={},notices=[];
    bridge({on:(n,f)=>handlers[n]=f,registerTool:x=>tools[x.name]=x,registerCommand:(n,x)=>commands[n]=x,registerFlag(){},getActiveTools:()=>[]});
    const ctx={cwd:root,isIdle:()=>true,ui:{setStatus(){},notify:s=>notices.push(s)},sessionManager:{getSessionId:()=>id.repeat(36),getSessionName:()=>name,getHeader:()=>({}),getSessionDir:()=>root,getBranch:()=>[]}};
    return {handlers,tools,commands,notices,ctx,run:async (name,args)=>JSON.parse((await tools[name].execute('x',args,undefined,undefined,ctx)).content[0].text)};
  };
  const source=make('a','Source'),reader=make('b','Reader');
  t.after(()=>{source.handlers.session_shutdown({reason:'shutdown'},source.ctx); reader.handlers.session_shutdown({reason:'shutdown'},reader.ctx);});
  await waitFor(()=>process.getBuiltinModule('node:fs').existsSync(root+'/pi-companion/hub.sock'),'hub socket');
  await source.commands.remote.handler('connect 127.0.0.1',source.ctx);
  await waitFor(()=>source.notices.some(s=>s.includes('Connected to Companion')),'source connected');
  await reader.commands.join.handler('',reader.ctx);
  await waitFor(()=>reader.notices.some(s=>s.includes('Joined Companion')),'reader connected');
  assert(source.notices.some(s=>s.includes('connected sessions can read this Page into their models')));
  assert(reader.notices.some(s=>s.includes('connected sessions can read this Page into their models')));
  assert.equal(process.getBuiltinModule('node:fs').existsSync(root+'/pages'),false);
  await source.run('set_session_pitch',{pitch:'Before any Page'});
  assert.equal((await reader.run('list_sessions',{})).sessions[0].pitch,'Before any Page');
  assert.equal(process.getBuiltinModule('node:fs').existsSync(root+'/pages'),false, 'pitch must not create disk state');
  await source.run('set_session_pitch',{pitch:''});
  await source.run('update_page',{base:'new',markdown:'# Alpha\nold\n# Beta\ntwo\n',summary:'initial'});
  const roster=await reader.run('list_sessions',{});
  assert.equal(roster.sessions.length,1); assert.equal(roster.sessions[0].name,'Source');
  assert.equal(roster.sessions[0].pitch,'');
  const sid=roster.sessions[0].source;
  assert.match(sid,/^[a-f0-9-]{36}$/);
  assert.deepEqual(await source.run('set_session_pitch',{pitch:'Local prototype'}),{pitch:'Local prototype'});
  assert.equal((await reader.run('list_sessions',{})).sessions[0].pitch,'Local prototype');
  await assert.rejects(reader.run('set_session_pitch',{pitch:'hijack',source:sid}),/pitch|invalid/i);
  await assert.rejects(reader.run('set_session_pitch',{pitch:'hijack',target:sid}),/pitch|invalid/i);
  assert.equal((await reader.run('list_sessions',{})).sessions[0].pitch,'Local prototype');
  await source.run('set_session_pitch',{pitch:'Revised focus'});
  assert.equal((await reader.run('list_sessions',{})).sessions[0].pitch,'Revised focus');
  await source.run('set_session_pitch',{pitch:''});
  assert.equal((await reader.run('list_sessions',{})).sessions[0].pitch,'');
  const listed=await reader.run('list_sections',{source:sid});
  assert.deepEqual(listed.sections,[{index:0,name:'Alpha',level:1},{index:1,name:'Beta',level:1}]);
  const selected=await reader.run('get_section',{source:sid,index:0,revision:listed.revision});
  assert.equal(selected.markdown,'old\n'); assert.equal(selected.base,undefined);
  await assert.rejects(reader.run('update_section',{source:sid,index:0,base:'x',markdown:'bad',summary:'bad'}),/access/i);
  const local=await source.run('get_section',{index:0});
  await source.run('update_section',{index:0,base:local.base,markdown:'new\n',summary:'edit'});
  await assert.rejects(reader.run('get_section',{source:sid,index:0,revision:listed.revision}),/stale/i);
  assert.equal((await reader.run('get_section',{source:sid,index:0})).markdown,'new\n');
  await source.run('set_session_pitch',{pitch:'Temporary'});
  await source.commands.remote.handler('disconnect',source.ctx);
  for (let i=0;i<100;i++) { if (!(await reader.run('list_sessions',{})).sessions.length) break; await sleep(20); }
  assert.deepEqual(await reader.run('list_sessions',{}),{sessions:[]});
  await assert.rejects(reader.run('get_section',{source:sid,index:0}),/access/i);
  await source.commands.join.handler('',source.ctx);
  await waitFor(()=>source.notices.some(s=>s.includes('Joined Companion')),'source rejoined');
  const rejoined=(await reader.run('list_sessions',{})).sessions[0];
  assert.notEqual(rejoined.source,sid);
  assert.equal(rejoined.pitch,'', 'pitch does not survive reconnect');
});
