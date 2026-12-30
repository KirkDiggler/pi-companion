// Run with node walk.mjs. Real Pi terminals and Chrome; local scripted provider only.
import { chromium } from 'playwright-core';
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync, copyFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { sampleGap, workspace } from './fixture.mjs';
import { createServer as tcpServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';
import tls from 'node:tls';
import { read, save } from './artifact.mjs';
import { artifactTool } from './page-tools.mjs';
import { existsSync } from 'node:fs';
mkdirSync('.superpowers', { recursive: true });
const root = mkdtempSync('/tmp/companion-walk-');
process.env.COMPANION_HOME = root + '/pages';
const launchTest = process.env.DISPATCH_WALK === '1';
mkdirSync(root + '/.config/pi-companion', { recursive: true });
writeFileSync(root + '/.config/pi-companion/activity.json', JSON.stringify({ targets: [{ path: root + '/public-source', label: 'README.md' }] }));
const starts = [];
const pagePrompts = [];
const pageReads = [];
const cloneAvailability = [];
const headingAvailability = [];
let imageReceipt, firstQuestionId, firstRevision;
const secondQuestion = 'Can I share a <draft> preview?',
  mapAnswer = 'The reader opens the published copy.\nEdits to <draft> stay separate.',
  laterAnswer = 'A later clarification for the first drawing only.',
  missingQuestionId = '11111111-1111-4111-8111-111111111111';
const pageCalls = [
  ['read_page', {}],
  [
    'update_page',
    { base: 'new', markdown: '# Two guards\n\nOnly one joins the game.', summary: 'First decision' },
  ],
  ['read_shape_map', {}],
  [
    'update_shape_map',
    {
      base: 'new',
      title: 'Patrol and play',
      summary: 'Trace',
      nodes: [
        { id: 'guard', name: 'Guard' },
        { id: 'game', name: 'Game' },
      ],
      links: [{ from: 'guard', to: 'game', label: 'joins' }],
    },
  ],
];
const packagePath = root + '/.local/share/pi-companion/app';
const release = JSON.parse(readFileSync('package.json', 'utf8')).version;
const piEnvironment = (agent) => ({
  ...process.env,
  HOME: root,
  PI_CODING_AGENT_DIR: agent,
  PI_OFFLINE: '1',
  XDG_RUNTIME_DIR: root,
  npm_config_cache: process.env.npm_config_cache || process.env.HOME + '/.npm',
});
const piPackage = (agent, verb) =>
  execFileSync('pi', [verb, packagePath], { env: piEnvironment(agent), encoding: 'utf8' });
const reserve = tcpServer();
await new Promise((r) => reserve.listen(0, '127.0.0.1', r));
const port = reserve.address().port;
await new Promise((r) => reserve.close(r));
if (launchTest) {
  assert(process.env.DISPLAY && process.env.DBUS_SESSION_BUS_ADDRESS, 'Use the isolated Xvfb walk');
  mkdirSync(root + '/sample-workspace');
  mkdirSync(root + '/.config/pi-companion', { recursive: true });
  writeFileSync(
    root + '/.config/pi-companion/dispatch.json',
    JSON.stringify({
      ...workspace,
      directory: root + '/sample-workspace',
      pi: root + '/.pi/agent/bin/pi',
    }),
    { mode: 0o600 },
  );
  mkdirSync(root + '/.pi/agent/bin', { recursive: true });
  const real = execFileSync('which', ['pi'], { encoding: 'utf8' }).trim();
  assert(/^\/[a-zA-Z0-9_./-]+$/.test(real));
  writeFileSync(
    root + '/.pi/agent/bin/pi',
    `#!/bin/sh\necho $$ > '${root}/worker.pid'\nexec '${real}' --agent-dir '${root}/worker' --offline --no-approve --no-context-files --no-mcp --no-skills --no-prompt-templates --no-builtin-tools --model sample/demo --tui-mode regular "$@"\n`,
    { mode: 0o700 },
  );
}
const model = createServer(async (req, res) => {
  if (req.url === '/compact-hook') return model.emit('compact-hook', () => res.end());
  let input = '';
  for await (const b of req) input += b;
  const data = JSON.parse(input);
  const content = data.messages.at(-1).content;
  const text = typeof content === 'string' ? content : content[0].text;
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  function push(delta, finish_reason = null, usage) {
    res.write(
      'data: ' +
        JSON.stringify({
          id: 'sample',
          object: 'chat.completion.chunk',
          created: 1,
          model: 'demo',
          usage,
          choices: [{ index: 0, delta, finish_reason }],
        }) +
        '\n\n',
    );
  }
  if (
    Array.isArray(content) &&
    content.some(
      (c) =>
        c.type === 'image_url' && /^data:image\/(webp|png|jpeg);base64,.{100}/.test(c.image_url.url),
    )
  ) {
    push({
      role: 'assistant',
      content: text.includes('From my camera')
        ? 'Camera image received'
        : 'Photo without caption received',
    });
    push({}, 'stop');
    res.end('data: [DONE]\n\n');
    return;
  }
  function call(id, name, args) {
    push({ role: 'assistant', tool_calls: [{
      index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(args) },
    }] });
    push({}, 'tool_calls');
    res.end('data: [DONE]\n\n');
  }
  function say(content) {
    push({ role: 'assistant', content });
    push({}, 'stop');
    res.end('data: [DONE]\n\n');
  }
  if (text.startsWith('<conversation>')) {
    const finish = (reason = 'stop') => {
      push({ role: 'assistant', content: 'Walk checkpoint.' });
      push({}, reason);
      res.end('data: [DONE]\n\n');
    };
    if (!model.emit('summary', finish)) finish(); // Pi may also summarize a split turn.
    return;
  }
  if (text === 'Hold this turn') return model.emit('turn', () => say('Turn finished.'));
  if (text === 'Trigger automatic compaction') {
    push({ role: 'assistant', content: 'Reached the context threshold.' });
    push({}, 'stop', { prompt_tokens: 120000, completion_tokens: 1, total_tokens: 120001 });
    return res.end('data: [DONE]\n\n');
  }
  const resultId = data.messages.at(-1).tool_call_id;
  const issued = text.match(/ · questionId: ([a-f0-9-]{36})\n/)?.[1];
  if (text.endsWith('Why does this go through here?')) {
    firstQuestionId = issued;
    firstRevision = text.match(/Map question · ([a-f0-9]{40}) /)?.[1];
  }
  if (text.endsWith(secondQuestion))
    return call('call_map_reply', 'reply_to_map_question', { questionId: firstQuestionId, answer: mapAnswer });
  if (text.endsWith('Which guard?'))
    return call('call_map_reply', 'reply_to_map_question', { questionId: issued, answer: 'The guard on patrol.' });
  if (text.endsWith('Who is next?'))
    return call('call_child_reply', 'reply_to_map_question', { questionId: issued, answer: 'The next patrol.' });
  if (resultId === 'call_child_reply') return say('Child reply attempted.');
  if (text === 'Check unrelated question' || text === 'Check missing question')
    return call('call_map_check', 'reply_to_map_question', {
      questionId: text === 'Check missing question' ? missingQuestionId : firstQuestionId, answer: mapAnswer,
    });
  if (text === 'Clarify earlier answer')
    return call('call_map_later', 'reply_to_map_question', { questionId: firstQuestionId, answer: laterAnswer });
  if (resultId === 'call_map_check')
    return say(/unknown|ambiguous/i.test(text) ? 'Question rejected.' : 'Unexpected reply.');
  if (resultId === 'call_map_reply') return say('Reply attempted.');
  if (resultId === 'call_map_later') return say('Clarification attempted.');
  if (text === 'Link prior exchange') return call('call_destination', 'read_shape_map', {});
  if (resultId === 'call_destination') {
    // Use only the tool outputs visible to this model, including the exact reply, panel and anchor IDs.
    const output = data.messages.find((m) => m.tool_call_id === 'call_map_reply')?.content;
    const receipt = typeof output === 'string' ? output : output?.[0].text;
    if (!receipt?.includes('replyId')) return say('No replyId in reply tool output.');
    const { questionId, replyId } = JSON.parse(receipt);
    const map = JSON.parse(text);
    const name = map.custom ? 'Reader' : 'Guard → Game';
    const panel = map.panels?.find((p) => p.items.some((i) => i.name === name));
    if (!panel) return say('No destination in read_shape_map.');
    const anchor = panel.items.find((i) => i.name === name).id;
    return call('call_link', 'link_map_exchange', {
      questionId, replyId, revision: map.base, panel: panel.id, anchor,
    });
  }
  if (text === 'Check inherited link') {
    const offered = data.tools?.map((tool) => tool.function.name) || [];
    const system = JSON.stringify(data.messages.filter((message) => message.role === 'system'));
    cloneAvailability.push({ link: offered.includes('link_map_exchange'), reply: offered.includes('reply_to_map_question'),
      get: offered.includes('get_section'), update: offered.includes('update_section'), guidance: system.includes('For a localized Page edit') });
  }
  if ([
    'Check inherited link', 'Check inherited question', 'Check stale link', 'Check wrong panel', 'Clarify guard',
  ].includes(text)) {
    const previous = data.messages.flatMap((m) => m.tool_calls || []).find((c) => c.id === 'call_link');
    if (!previous) return say('Missing link call.');
    const args = JSON.parse(previous.function.arguments);
    if (text === 'Check inherited question' || text === 'Clarify guard')
      return call(text === 'Clarify guard' ? 'call_map_later' : 'call_map_check',
        'reply_to_map_question', { questionId: args.questionId, answer: laterAnswer });
    if (text === 'Check stale link') args.revision = firstRevision;
    if (text === 'Check wrong panel') args.panel = 'start';
    return call('call_check_link', 'link_map_exchange', args);
  }
  if (resultId === 'call_check_link') {
    if (/read_shape_map/.test(text)) return say('Stale link rejected.');
    if (/Unknown map selection/.test(text)) return say('Wrong panel rejected.');
    return say(/unknown|ambiguous/i.test(text) ? 'Link rejected.' : 'Unexpected link.');
  }
  if (resultId === 'call_link') return say('Link attempted.');
  const pin = text.match(/^\[Page feedback · revision ([a-f0-9]{40})\]/);
  if (pin && data.messages.at(-1).role === 'user') {
    push({ role: 'assistant', tool_calls: [{
      index: 0, id: 'call_pinned_page', type: 'function',
      function: { name: 'read_page', arguments: JSON.stringify({ revision: pin[1] }) },
    }] });
    push({}, 'tool_calls');
    res.end('data: [DONE]\n\n');
    return;
  }
  if (data.messages.at(-1).tool_call_id === 'call_pinned_page') {
    const result = JSON.parse(text);
    pageReads.push(result);
    push({ role: 'assistant', content: `Read ${result.revision}: ${result.markdown.split('\n')[0]}` });
    push({}, 'stop');
    res.end('data: [DONE]\n\n');
    return;
  }
  const previous = data.messages.at(-1).tool_call_id?.match(/^call_artifact_(\d)$/);
  if (['private-0', 'Only one guard joins the game', 'Before clone join', 'desktop still here'].includes(text)) {
    const system = JSON.stringify(data.messages.filter((m) => m.role === 'system'));
    pagePrompts.push({
      text,
      goals: [
        'multiple goals', 'what each question blocks', 'independent authorized work',
        'next batch', 'requested pauses and approval boundaries', 'continues while idle',
      ].every((phrase) => system.includes(phrase)),
      guided: system.includes('companion_page'),
      mapGuidance: /reply_to_map_question|link_map_exchange|questionId|replyId/.test(system),
      explicitReply: /reply_to_map_question[^.]*questionId/.test(system),
      contextOnly: /link_map_exchange[^.]*replyId[^.]*context[^.]*not[^.]*approval/.test(system),
      tools:
        data.tools
          ?.map((t) => t.function.name)
          .filter((n) =>
            ['reply_to_map_question', 'link_map_exchange'].includes(n) || pageCalls.some(([name]) => name === n),
          ) || [],
    });
  }
  if (text === 'The guard returns after play' || previous?.[1] === '4' || previous?.[1] === '5') {
    if (previous?.[1] === '5') {
      push({ role: 'assistant', content: 'Fixture map revised.' });
      push({}, 'stop');
    } else {
      const revise = previous?.[1] === '4';
      const args = revise
        ? {
            ...pageCalls[3][1],
            base: JSON.parse(text).base,
            title: 'Return to patrol',
            summary: 'Clarify the return trip',
          }
        : {};
      push({
        role: 'assistant',
        tool_calls: [
          {
            index: 0,
            id: revise ? 'call_artifact_5' : 'call_artifact_4',
            type: 'function',
            function: {
              name: revise ? 'update_shape_map' : 'read_shape_map',
              arguments: JSON.stringify(args),
            },
          },
        ],
      });
      push({}, 'tool_calls');
    }
    res.end('data: [DONE]\n\n');
    return;
  }
  if (text === 'private-0' || text === 'Only one guard joins the game') {
    headingAvailability.push({ text, tool: !!data.tools?.some(t => t.function.name === 'public_activity_heading'), guidance: JSON.stringify(data.messages.filter(m => m.role === 'system')).includes('companion_activity') });
  }
  if (text === 'Check disabled heading' || text === 'Check enabled heading') {
    headingAvailability.push({ text, tool: !!data.tools?.some(t => t.function.name === 'public_activity_heading'), guidance: JSON.stringify(data.messages.filter(m => m.role === 'system')).includes('companion_activity') });
    return say('Heading selection checked.');
  }
  if (text === 'Exercise grouped activity') {
    push({ role: 'assistant', tool_calls: [
      { index: 0, id: 'group_heading', type: 'function', function: { name: 'public_activity_heading', arguments: JSON.stringify({ heading: 'Reviewing documentation' }) } },
      { index: 1, id: 'group_read', type: 'function', function: { name: 'read', arguments: JSON.stringify({ path: root + '/public-source' }) } },
    ] });
    push({}, 'tool_calls'); res.end('data: [DONE]\n\n'); return;
  }
  if (data.messages.at(-1).tool_call_id === 'group_read') return say('Grouped activity finished.');
  if (text === 'Exercise activity failure' || text === 'Exercise activity unchanged' ||
      text === 'Exercise activity unknown' || data.messages.at(-1).tool_call_id === 'activity_read_unknown' ||
      data.messages.at(-1).tool_call_id === 'activity_read' ||
      data.messages.at(-1).tool_call_id === 'activity_update') {
    const prior = data.messages.at(-1).tool_call_id;
    if (prior === 'activity_update') {
      push({ role: 'assistant', content: 'Activity fixture finished.' });
      push({}, 'stop');
    } else {
      const fail = text === 'Exercise activity failure';
      const read = text === 'Exercise activity unchanged' || text === 'Exercise activity unknown';
      const unknown = text === 'Exercise activity unknown' || prior === 'activity_read_unknown';
      const args = read ? {} : fail
        ? { base: 'new', markdown: '# Private fixture', summary: 'private fixture summary' }
        : { base: JSON.parse(text).base, markdown: JSON.parse(text).markdown,
          summary: unknown ? 'Activity unknown fixture' : 'Unchanged fixture' };
      push({ role: 'assistant', tool_calls: [{ index: 0, id: read ? (unknown ? 'activity_read_unknown' : 'activity_read') : 'activity_update',
        type: 'function', function: { name: read ? 'read_page' : 'update_page', arguments: JSON.stringify(args) } }] });
      push({}, 'tool_calls');
    }
    res.end('data: [DONE]\n\n');
    return;
  }
  if (text === 'Only one guard joins the game' || previous) {
    const index = previous ? Number(previous[1]) + 1 : 0;
    if (index === pageCalls.length) {
      push({ role: 'assistant', content: 'Fixture artifacts ready.' });
      push({}, 'stop');
    } else {
      const [name, args] = pageCalls[index];
      push({
        role: 'assistant',
        tool_calls: [
          {
            index: 0,
            id: 'call_artifact_' + index,
            type: 'function',
            function: { name, arguments: JSON.stringify(args) },
          },
        ],
      });
      push({}, 'tool_calls');
    }
    res.end('data: [DONE]\n\n');
    return;
  }
  if (text === 'Show the castle screenshot') {
    if (!data.tools?.some((t) => t.function.name === 'share_image')) {
      push({ role: 'assistant', content: 'Image tool absent' });
      push({}, 'stop');
    } else {
      push({
        role: 'assistant',
        tool_calls: [
          {
            index: 0,
            id: 'call_shot',
            type: 'function',
            function: {
              name: 'share_image',
              arguments: JSON.stringify({ path: root + '/shot.png', caption: 'Castle screenshot [detail]' }),
            },
          },
        ],
      });
      push({}, 'tool_calls');
    }
    res.end('data: [DONE]\n\n');
    return;
  }
  if (data.messages.at(-1).tool_call_id === 'call_shot') {
    imageReceipt = text;
    pageCalls[1][1].markdown += '\n\n' + text.split('\n\n').at(-1);
    push({
      role: 'assistant',
      content:
        '[Inspect castle](https://example.org/keep) https://example.org/room /tmp/p1648.png [local](file:///tmp/private) ![external](https://example.org/no.png)',
    });
    push({}, 'stop');
    res.end('data: [DONE]\n\n');
    return;
  }
  if (text === 'Offer the sample gap') {
    push({
      role: 'assistant',
      tool_calls: [
        {
          index: 0,
          id: 'call_gap',
          type: 'function',
          function: { name: 'add_gap', arguments: JSON.stringify(sampleGap) },
        },
      ],
    });
    push({}, 'tool_calls');
    res.end('data: [DONE]\n\n');
    return;
  }
  if (typeof text === 'string' && text.startsWith('Companion assignment:')) {
    starts.push(text);
    push({
      role: 'assistant',
      content: 'Starting isolated fixture.',
      tool_calls: [
        {
          index: 0,
          id: 'call_focus',
          type: 'function',
          function: {
            name: 'companion_report',
            arguments: JSON.stringify({ kind: 'focus', text: 'Inspecting the document preview' }),
          },
        },
      ],
    });
    push({}, 'tool_calls');
    res.end('data: [DONE]\n\n');
    return;
  }
  if (data.messages.at(-1).role === 'tool' && data.messages.at(-1).tool_call_id === 'call_finding') {
    push({
      role: 'assistant',
      tool_calls: [
        {
          index: 0,
          id: 'call_handoff',
          type: 'function',
          function: {
            name: 'companion_report',
            arguments: JSON.stringify({
              kind: 'handoff',
              text: 'Fixture ready for consumer verification',
            }),
          },
        },
      ],
    });
    push({}, 'tool_calls');
    res.end('data: [DONE]\n\n');
    return;
  }
  if (data.messages.at(-1).role === 'tool' && data.messages.at(-1).tool_call_id === 'call_focus') {
    push({
      role: 'assistant',
      tool_calls: [
        {
          index: 0,
          id: 'call_finding',
          type: 'function',
          function: {
            name: 'companion_report',
            arguments: JSON.stringify({
              kind: 'finding',
              text: 'Fixture finding: compare the two supplied terms',
            }),
          },
        },
      ],
    });
    push({}, 'tool_calls');
    res.end('data: [DONE]\n\n');
    return;
  }
  if (text.startsWith('Follow activity stream ')) {
    push({ role: 'assistant', content: text + ' started.' });
    return model.emit('activity', () => {
      push({ content: '\n\n' + 'Live stream content. '.repeat(70) + '\n\n' + text + ' complete.' });
      push({}, 'stop');
      res.end('data: [DONE]\n\n');
    });
  }
  if (text === 'draw the route') {
    push({ role: 'assistant', content: 'Route\n\n```mermaid\nflowchart TD\n A[Gate] -->' });
    await sleep(1600);
    push({ content: ' B[Castle]\n```\n\n```mermaid\nnot a chart\n```\n\n```js\nconst gate = 1;\n```' });
    push({}, 'stop');
    res.end('data: [DONE]\n\n');
    return;
  }
  push({ role: 'assistant', content: 'Received: ' + text });
  if (text === 'check activity') {
    await sleep(1000);
    push({ content: ' · streaming' });
    await sleep(1600);
  } else await sleep(120);
  push({ content: ' — done.' });
  push({}, 'stop');
  res.end('data: [DONE]\n\n');
});
await new Promise((r) => model.listen(0, '127.0.0.1', r));
const children = [];
async function terminal(i) {
  const dir = root + '/' + i;
  mkdirSync(dir, { recursive: true });
  if (i !== 0) piPackage(dir, 'install');
  if (i === 1) {
    // Keep the fixture small. Load a second extension after Companion to stall the success hook.
    const settings = JSON.parse(readFileSync(dir + '/settings.json', 'utf8'));
    settings.compaction = { keepRecentTokens: 32 };
    settings.packages.push(dir + '/compact.ts');
    writeFileSync(dir + '/settings.json', JSON.stringify(settings));
    writeFileSync(dir + '/compact.ts', `
      import { appendFileSync } from 'node:fs';
      export default function(pi) {
        for (const type of ['agent_start', 'session_before_compact', 'session_compact', 'session_compact_failed'])
          pi.on(type, async event => {
            appendFileSync('${root}/events', type + ':' + (event.reason || '') + '\\n');
            if (type === 'session_compact' && event.reason === 'manual')
              await fetch('http://127.0.0.1:${model.address().port}/compact-hook');
          });
      }
    `);
  }
  writeFileSync(
    dir + '/models.json',
    JSON.stringify({
      providers: {
        sample: {
          baseUrl: `http://127.0.0.1:${model.address().port}/v1`,
          api: 'openai-completions',
          apiKey: 'dummy',
          models: [{ id: 'demo', input: ['text', 'image'] }],
        },
      },
    }),
  );
  writeFileSync(
    dir + '/probe.ts',
    `import { Type } from 'typebox'; export default function(pi){let saved;pi.registerCommand('disableheading',{description:'test',handler:async()=>{saved=pi.getActiveTools();pi.setActiveTools(saved.filter(n=>n!=='public_activity_heading'))}});pi.registerCommand('enableheading',{description:'test',handler:async()=>pi.setActiveTools(saved)});pi.registerTool({name:'read',label:'Read',description:'Read a file',parameters:Type.Object({path:Type.String()}),async execute(){return {content:[{type:'text',text:'private result'}],details:{}}}});pi.registerCommand('probe',{description:'probe',handler:async(_,ctx)=>ctx.ui.notify('SESSION='+ctx.sessionManager.getSessionId(),'info')});pi.registerCommand('toolprobe',{description:'test',handler:async(_,ctx)=>ctx.ui.notify('TOOLPROBE='+['link_map_exchange','reply_to_map_question','get_section','update_section'].map(n=>Number(pi.getActiveTools().includes(n))).join(''),'info')});pi.registerCommand('waitprobe',{description:'test',handler:async(_,ctx)=>{await ctx.ui.confirm('Wait here','Continue?')}})}`,
  );
  const child = spawn(
    'script',
    [
      '-qefc',
      `stty rows 48 cols 180; exec pi --agent-dir ${dir} --offline ${i === 0 ? '--session-dir ' + dir + '/sessions' : '--no-session'} --no-approve --no-context-files --no-mcp --no-skills --no-prompt-templates --no-builtin-tools --model sample/demo -e ${dir}/probe.ts --tui-mode regular`,
      '/dev/null',
    ],
    { env: { ...piEnvironment(dir), PI_COMPANION_PORT: String(port), TERM: 'xterm-256color' } },
  );
  children.push(child);
  let log = '';
  child.stdout.on('data', (b) => (log += b.toString().replace(/\x1b\[[0-9;?<>:]*[a-zA-Z]/g, '')));
  const type = async (s) => {
    child.stdin.write(s);
    await sleep(135);
    child.stdin.write('\r');
    await sleep(240);
  };
  const expect = async (re) => {
    for (let k = 0; k < 95; k++) {
      if (re.test(log)) return log.match(re)[0];
      await sleep(100);
    }
    throw Error(
      'Missing ' +
        re +
        ' in terminal ' +
        i +
        ' ' +
        log
          .slice(-1600)
          .replace(/PIN:.*/g, '')
          .replace(/\s+/g, ' '),
    );
  };
  await sleep(2500);
  await type('/probe');
  const id = (await expect(/SESSION=[a-f0-9-]+/)).slice(8);
  await type('/name ' + ['Castle', 'Rules', 'Web', 'Web'][i]);
  await type('private-' + i);
  await expect(new RegExp('Received: private-' + i + ' — done'));
  await type('/remote status');
  await expect(/Pi Companion 0\.1\.0 · not connected/);
  return {
    child,
    type,
    expect,
    id,
    reset: () => {
      log = '';
    },
    esc: () => child.stdin.write('\x1b'),
  };
}
let browser;
try {
  const env = piEnvironment(root + '/0');
  mkdirSync(root + '/0/extensions', { recursive: true });
  const trial = root + '/0/extensions/pi-companion-dispatch-trial.ts';
  writeFileSync(trial, '');
  assert.throws(
    () => execFileSync('bash', ['install.sh'], { env, stdio: 'pipe' }),
    /Temporary extension/,
  );
  rmSync(trial);
  execFileSync('bash', ['install.sh'], { env, stdio: 'pipe' });
  assert(execFileSync('pi', ['list'], { env, encoding: 'utf8' }).includes(packagePath));
  assert(!existsSync(packagePath + '/node_modules/playwright-core'));
  assert(!existsSync(packagePath + '/node_modules/typebox'));
  const shim = root + '/fail-install';
  mkdirSync(shim);
  writeFileSync(shim + '/pi', '#!/bin/sh\nexit 1\n', { mode: 0o700 });
  writeFileSync(packagePath + '/old-release', 'preserve');
  assert.throws(() =>
    execFileSync('bash', ['install.sh'], {
      env: { ...env, PATH: shim + ':' + env.PATH },
      stdio: 'pipe',
    }),
  );
  assert.equal(readFileSync(packagePath + '/old-release', 'utf8'), 'preserve');
  console.log('PASS failed update restored prior package');
  console.log(
    'PASS refused conflicting loader; installed independent production package via pi install',
  );
  // Load a different version from exactly the same path before replacing the package.
  // Pi reloads the TS factory but may retain native ESM dependencies across /reload.
  const manifestPath = packagePath + '/package.json';
  const previous = JSON.parse(readFileSync(manifestPath, 'utf8'));
  previous.version = '0.1.0';
  writeFileSync(manifestPath, JSON.stringify(previous));
  const [a, b, c, d] = await Promise.all([0, 1, 2, 3].map(terminal));
  execFileSync('bash', ['install.sh'], { env, stdio: 'pipe' });
  await Promise.all([a, b, c, d].map((t) => t.type('/reload')));
  await sleep(1700);
  for (const t of [a, b, c, d]) {
    await t.type('/remote version');
    await t.expect(new RegExp('Pi Companion ' + release.replaceAll('.', '\\.')));
  }
  console.log('PASS four open Pi terminals picked up the new package version after /reload');
  // Disposable fixture only: withhold one successful acknowledgement past the bridge timeout.
  // The unchanged operation may have landed, so the client must report unknown, not failed.
  const fixtureHub = packagePath + '/hub.mjs';
  const hubSource = readFileSync(fixtureHub, 'utf8');
  const marker = '.then((result) => {';
  assert.equal(hubSource.split(marker).length, 2);
  writeFileSync(fixtureHub, hubSource.replace(marker, `.then(async (result) => {
          if (args?.summary === 'Activity unknown fixture') await new Promise((r) => setTimeout(r, 6500));`));
  if (launchTest) {
    mkdirSync(root + '/worker/extensions', { recursive: true });
    copyFileSync(root + '/0/models.json', root + '/worker/models.json');
    piPackage(root + '/worker', 'install');
  }

  await a.type('/join');
  await a.expect(/No Companion dashboard running/);
  assert(!existsSync(root + '/pi-companion/hub.sock'));
  await a.type('/remote connect 127.0.0.1');
  const url = await a.expect(/https:\/\/127.0.0.1:\d+\//);
  assert.equal(+new URL(url).port, port);
  const pin = (await a.expect(/PIN: [0-9]{10}/)).slice(5);
  const fp = (await a.expect(/SHA256: [0-9A-F:]{95}/)).slice(8);
  const socket = tls.connect({
    host: '127.0.0.1',
    port: Number(new URL(url).port),
    rejectUnauthorized: false,
  });
  await new Promise((r, j) => {
    socket.once('secureConnect', r);
    socket.once('error', j);
  });
  assert.equal(socket.getPeerCertificate().fingerprint256, fp);
  socket.end();
  browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome' });
  const p = await browser.newPage({ viewport: { width: 390, height: 820 }, ignoreHTTPSErrors: true });
  p.setDefaultTimeout(5500);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(url);
  const api = (path, body, auth = true) =>
    p.evaluate(
      async ({ path, body, auth }) =>
        (
          await fetch(path, {
            method: body ? 'POST' : 'GET',
            headers: {
              'Content-Type': 'text/plain',
              ...(auth ? { Authorization: 'Bearer ' + sessionStorage.getItem('access') } : {}),
            },
            body,
          })
        ).status,
      { path, body, auth },
    );
  assert.equal(await api('/events', null, false), 401);
  await p.fill('#pin', pin);
  await p.click('#pair button[type=submit]');
  const card = (name) => p.locator('.session').filter({ hasText: name });
  const blocked = (phase) => once(model, phase, { signal: AbortSignal.timeout(10000) });
  // Two sequential gated real streams: follow from the bottom, then keep a reader's position.
  async function checkActivityFollow(client, term, name) {
    for (const mode of ['bottom', 'reading']) {
      if (await client.getAttribute('#activityToggle', 'aria-expanded') === 'true') await client.click('#activityToggle');
      const prompt = `Follow activity stream ${name} ${mode}`;
      const pending = blocked('activity');
      await term.type(prompt);
      await client.locator('#draft').getByText(prompt + ' started.').waitFor();
      await client.evaluate(() => {
        workActivity = { ...workActivity, recent: Array(20).fill('Tool finished') };
        paintActivity();
        chatBottom();
      });
      if (mode === 'reading') await client.evaluate(() => scrollChat(100));
      const before = await client.evaluate(() => ({ top: chatTop(), following: chatAtBottom() }));
      assert.equal(before.following, mode === 'bottom', `${name}: test starts in the intended scroll state`);
      await client.click('#activityToggle');
      if (mode === 'bottom') assert(await client.evaluate(() => chatAtBottom()), `${name}: expanding must preserve follow`);
      else assert.equal(await client.evaluate(() => chatTop()), before.top, `${name}: expanding preserves non-bottom position`);
      const [releaseStream] = await pending;
      releaseStream();
      await client.locator('main article.assistant').getByText(prompt + ' complete.', { exact: false }).waitFor();
      if (mode === 'bottom') {
        assert(await client.evaluate(() => chatAtBottom()), `${name}: actual streamed text must keep following`);
        assert(await client.evaluate(() => {
          const last = document.querySelector('#draft article') || document.querySelector('main article:last-child');
          return last.getBoundingClientRect().bottom <= document.querySelector('#live footer').getBoundingClientRect().top + 2;
        }), `${name}: newest streamed message must not be covered by the composer`);
      } else assert.equal(await client.evaluate(() => chatTop()), before.top, `${name}: actual stream preserves non-bottom position`);
    }
    await client.click('#activityToggle');
  }
  await card('Castle').waitFor();
  assert.equal(await p.locator('.session').count(), 1);
  assert.equal(await p.locator('#build').innerText(), release);
  assert.throws(
    () => execFileSync('bash', ['install.sh'], { env, stdio: 'pipe' }),
    /Stop the running Companion service/,
  );
  assert.equal(await api('/pair', pin, false), 403);
  // A rejected registration should leave a useful reason, not a generic disconnect notice.
  await b.type('/remote connect 127.0.0.2');
  await b.expect(/Companion is already on 127\.0\.0\.1/);
  await Promise.all([b.type('/join'), c.type('/join'), d.type('/remote connect')]);
  await b.expect(/Joined Companion dashboard/);
  await b.type('/remote status');
  await b.expect(/connected · 4 sessions · paired/);
  await b.type('/join');
  await b.expect(/Already connected/);
  await p.locator('.session').nth(3).waitFor();
  assert.equal(await card('Web').count(), 2);
  await d.type('/name Web Client');
  await card('Web Client').waitFor();
  console.log('PASS one pairing, opt-in, four names, duplicate and rename');
  await p.getByText('Browser 1', { exact: true }).waitFor();
  const activityResponse = p.waitForResponse(url + 'activity');
  await p.locator('.session').filter({ hasText: 'Castle' }).click();
  assert.equal((await activityResponse).status(), 204);
  await p.fill('#composer textarea', 'phone draft');
  await b.type('/remote pair');
  const nextPin = (await b.expect(/PIN: [0-9]{10}/)).slice(5);
  assert.notEqual(nextPin, pin);
  const desktop = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    ignoreHTTPSErrors: true,
  });
  desktop.setDefaultTimeout(6500);
  desktop.on('pageerror', (e) => errors.push(e.message));
  await desktop.goto(url);
  await desktop.fill('#pin', nextPin);
  await desktop.click('#pair button[type=submit]');
  await desktop.getByText('Browser 2', { exact: true }).waitFor();
  const second = await desktop.evaluate(() => sessionStorage.getItem('access'));
  assert(second && second !== (await p.evaluate(() => sessionStorage.getItem('access'))));
  await desktop.locator('.session').filter({ hasText: 'Castle' }).click();
  await desktop.fill('#composer textarea', 'From Chrome');
  await desktop.click('#composer button');
  for (const client of [p, desktop])
    await client.getByText('Received: From Chrome — done.', { exact: true }).waitFor();
  assert.equal(await p.inputValue('#composer textarea'), 'phone draft');
  await desktop.fill('#composer textarea', 'desktop draft');
  await p.fill('#composer textarea', 'From Pixel');
  await p.click('#composer button');
  await desktop.getByText('Received: From Pixel — done.', { exact: true }).waitFor();
  assert.equal(await desktop.inputValue('#composer textarea'), 'desktop draft');
  await a.type('/remote devices');
  await a.expect(/1 · .*online/);
  await a.expect(/2 · .*online/);
  await desktop.fill('#composer textarea', 'draw the route');
  await desktop.click('#composer button');
  await p.locator('#draft code.language-mermaid').waitFor();
  assert.equal(await p.locator('#draft iframe').count(), 0);
  async function checkDiagram(client) {
    const reply = client.locator('main article').filter({ hasText: 'const gate = 1;' });
    await reply.locator('details[open] code').filter({ hasText: 'not a chart' }).waitFor();
    await reply.frameLocator('iframe').locator('svg').waitFor();
    assert.equal(await reply.locator('iframe').getAttribute('sandbox'), 'allow-scripts');
    assert.equal(await reply.locator('details:not([open]) code').count(), 1);
    await reply.locator('pre > code.language-js').waitFor();
    assert(await client.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await Promise.all([p, desktop].map(checkDiagram));
  await p.screenshot({ path: root + '/shot.png' });
  const uploads = [];
  p.on('request', (r) => {
    if (r.url().includes('/upload/')) uploads.push(r.url());
  });
  await p.locator('#cameraFile').setInputFiles(root + '/shot.png');
  await p.locator('#attachment img').waitFor();
  await p.click('#removePhoto');
  assert(await p.isHidden('#attachment'));
  await p.locator('#galleryFile').setInputFiles(root + '/shot.png');
  await p.fill('#composer textarea', 'From my camera');
  await p.click('#sessions');
  await card('Rules').click();
  assert(await p.isHidden('#attachment'));
  await p.click('#sessions');
  await card('Castle').click();
  await p.locator('#attachment img').waitFor();
  await p.screenshot({ path: '.superpowers/preview.png' });
  assert.equal(uploads.length, 0);
  await p.click('#composer button');
  await desktop.getByText('Camera image received', { exact: true }).waitFor();
  assert.equal(uploads.length, 1);
  assert(await p.isHidden('#attachment'));
  await p.locator('main article.user img').waitFor();
  await desktop.evaluate(
    async (data) => {
      const dt = new DataTransfer();
      dt.items.add(
        new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], 'paste.png', {
          type: 'image/png',
        }),
      );
      document
        .querySelector('#composer textarea')
        .dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }),
        );
    },
    readFileSync(root + '/shot.png').toString('base64'),
  );
  await desktop.locator('#attachment img').waitFor();
  await desktop.fill('#composer textarea', '');
  await desktop.click('#composer button');
  await p.getByText('Photo without caption received', { exact: true }).waitFor();
  await p.locator('main article.user img').last().click();
  await p.locator('#imageViewer strong').evaluate((el) => (el.textContent = 'Long caption '.repeat(12)));
  assert(
    await p
      .locator('#imageViewer button')
      .evaluate(
        (el) => getComputedStyle(el).whiteSpace === 'nowrap' && el.scrollWidth <= el.clientWidth,
      ),
  );
  await p.click('#imageViewer button');
  console.log(
    'PASS private camera/gallery draft, remove, session isolation, explicit image + text and clipboard image-only delivery, narrow Close',
  );
  await a.type('Show the castle screenshot');
  const shot = (client) => client.locator('main img[alt="Castle screenshot [detail]"]');
  for (const client of [p, desktop]) {
    // Images load on intersection. A prior preview click can leave the viewport above the new reply.
    await client.getByRole('button', { name: 'Enlarge Castle screenshot' }).scrollIntoViewIfNeeded();
    await shot(client).waitFor();
    await client.getByRole('link', { name: 'Inspect castle' }).waitFor();
    assert.equal(await client.locator('main a[href="https://example.org/room"]').count(), 1);
    assert.equal(
      await client
        .locator(
          'main a:not([href^="https://"]),main article.assistant img:not([alt="Castle screenshot [detail]"]) ',
        )
        .count(),
      0,
    );
    assert.equal(await shot(client).evaluate((img) => img.naturalWidth), 390);
    await shot(client).click();
    await client.locator('#imageViewer[open] img').waitFor();
    await client.locator('#imageViewer img').click();
    await client.locator('#imageViewer img.zoomed').waitFor();
    if (client === p) await p.screenshot({ path: '.superpowers/phone-image.png' });
    await client.locator('#imageViewer button').click();
  }
  const path = await p.locator('main article.assistant .photo').getAttribute('data-source');
  assert(imageReceipt.endsWith(`\n\n![Castle screenshot detail](companion:${path.split('/').pop()})`));
  assert.equal(await api(path, null, false), 401);
  assert.equal(
    await api(path.replace(path.split('/')[2], await card('Rules').getAttribute('data-id'))),
    404,
  );
  rmSync(root + '/shot.png');
  // Simulate Wi-Fi silently dropping the roster stream. Compress just its watchdog.
  await desktop.addInitScript(() => {
    const fetch = window.fetch.bind(window),
      timeout = window.setTimeout.bind(window);
    let stall = true;
    window.fetch = (url, ...args) => {
      if (url === '/events' && stall) {
        stall = false;
        return Promise.resolve(
          new Response(
            new ReadableStream({
              cancel() {
                window.stallCancelled = true;
              },
            }),
          ),
        );
      }
      return fetch(url, ...args);
    };
    window.setTimeout = (fn, ms, ...args) =>
      timeout(fn, ms === 50_000 && !window.stallCancelled ? 150 : ms, ...args);
  });
  await desktop.reload();
  await desktop.waitForFunction(() => window.stallCancelled);
  await checkDiagram(desktop);
  assert.equal(await desktop.evaluate(() => sessionStorage.getItem('access')), second);
  await shot(desktop).waitFor();
  await desktop.locator('main article.user .photo').first().scrollIntoViewIfNeeded();
  await desktop.locator('main article.user img').nth(1).waitFor();
  assert.equal(await desktop.locator('main article.user img').count(), 2);
  console.log(
    'PASS shared image, enlarged view, authorized session scope, history without source file and HTTP links',
  );
  console.log('PASS silent browser stream recovers without a new PIN');
  console.log(
    'PASS inline Mermaid on phone, desktop and history with partial, malformed and ordinary code',
  );
  await desktop.getByText('private-0', { exact: true }).waitFor();
  await b.type('/remote revoke 2');
  await b.expect(/Revoked browser 2/);
  await desktop.locator('#pin').waitFor();
  assert.equal(await desktop.evaluate(() => sessionStorage.getItem('access')), null);
  assert.equal(
    (
      await desktop.request.get(url + 'events', { headers: { authorization: 'Bearer ' + second } })
    ).status(),
    401,
  );
  await p.fill('#composer textarea', 'Still paired');
  await p.click('#composer button');
  await p.getByText('Received: Still paired — done.', { exact: true }).waitFor();
  await p.click('#sessions');
  assert.equal(await p.locator('.session').count(), 4);
  await c.type('/remote pair');
  const thirdPin = (await c.expect(/PIN: [0-9]{10}/)).slice(5);
  await desktop.fill('#pin', thirdPin);
  await desktop.click('#pair button[type=submit]');
  await desktop.getByText('Browser 3', { exact: true }).waitFor();
  await desktop.close();
  await c.type('/remote devices');
  await c.expect(/3 · .*offline/);
  await c.type('/remote revoke 3');
  await c.expect(/Revoked browser 3/);
  await c.type('/remote status');
  await c.expect(/connected · 4 sessions · paired · 1 browser ·/);
  console.log(
    'PASS two isolated browser profiles, live chat both ways, independent drafts, reload, revoke, re-pair, offline listing and four retained sessions',
  );
  if (launchTest) {
    await d.type('/name Existing library#42');
    await b.type('Offer the sample gap');
    await p.locator('#work').getByText('Review brief').waitFor();
    assert.equal(await api('/dispatch', '{}', false), 401);
    assert.equal(
      (
        await p.request.post(url + 'dispatch', {
          headers: {
            origin: 'https://example.org',
            authorization: 'Bearer ' + (await p.evaluate(() => sessionStorage.getItem('access'))),
            'content-type': 'text/plain',
          },
          data: '{}',
        })
      ).status(),
      403,
    );
    await p.getByRole('button', { name: 'Open existing · Existing library#42' }).click();
    await p.getByText('private-3', { exact: true }).waitFor();
    assert(!existsSync(root + '/worker.pid'));
    await p.click('#sessions');
    await p.getByText('Review brief').click();
    await p.locator('#reviewDialog[open]').waitFor();
    assert.match(await p.locator('#existingWarning').innerText(), /Existing library#42/);
    const brief = await p.locator('#briefText').innerText();
    assert.match(brief, /example\/library\/issues\/42/);
    assert(!brief.includes('private-1'));
    assert.equal(
      await p.locator('#workdir').innerText(),
      root + '/sample-workspace',
      'never dispatch from the real workspace in a test',
    );
    await p.click('#cancelLaunch');
    assert(!existsSync(root + '/worker.pid'));
    await d.type('/name Web Client');
    await card('Web Client').waitFor();
    await p.getByText('Review brief').click();
    await p.locator('#reviewDialog[open]').waitFor();
    await p.screenshot({ path: '.superpowers/brief.png' });
    await p.click('#confirmLaunch');
    try {
      await p.locator('.session').nth(4).waitFor({ timeout: 13000 });
      await b.expect(/Fixture ready for consumer verification/);
      await p.getByText('Fixture ready for consumer verification', { exact: true }).waitFor();
      await card('library#42').waitFor();
      await p
        .getByText('Fixture finding: compare the two supplied terms', { exact: true })
        .waitFor({ timeout: 10000 });
      assert.deepEqual(starts, [brief]);
      assert.match(await p.locator('#work').innerText(), /Inspecting the document preview/);
      assert.match(execFileSync('xwininfo', ['-root', '-tree'], { encoding: 'utf8' }), /konsole/i);
      await p.screenshot({ path: '.superpowers/active.png' });
      console.log(
        'PASS reviewed once, Konsole window, real Pi auto-join and exact kickoff, focus + finding + handoff to source',
      );
    } catch (e) {
      console.error(
        'worker log',
        execFileSync(
          'find',
          [root + '/worker', '-name', '*.jsonl', '-exec', 'tail', '-c', '1500', '{}', ';'],
          { encoding: 'utf8' },
        ),
      );
      console.error(
        'board',
        await p.locator('#work').innerText(),
        starts.length,
        'starts, worker pid?',
        existsSync(root + '/worker.pid'),
      );
      throw e;
    } finally {
      if (existsSync(root + '/worker.pid')) {
        const pid = Number(readFileSync(root + '/worker.pid', 'utf8'));
        if (pid > 1) {
          try {
            process.kill(pid, 'SIGTERM');
          } catch {}
        }
      }
    }
    await card('library#42').waitFor({ state: 'hidden' });
  }
  await c.type('/waitprobe');
  await card('Waiting').waitFor();
  const waitId = await card('Waiting').getAttribute('data-id');
  assert.equal(await api('/send/' + waitId, 'no'), 409);
  await p.screenshot({ path: '.superpowers/dashboard.png' });
  c.esc();
  await card('Waiting').waitFor({ state: 'hidden' });
  const bId = await card('Rules').getAttribute('data-id');
  assert.equal(await api('/artifact/' + bId, null, false), 401);
  assert.equal(await api('/send/' + bId, 'no', false), 401);
  const token = await p.evaluate(() => sessionStorage.getItem('access'));
  assert.equal(
    (
      await p.request.post(url + 'send/' + bId, {
        headers: {
          origin: 'https://example.org',
          authorization: 'Bearer ' + token,
          'content-type': 'text/plain',
        },
        data: 'no',
      })
    ).status(),
    403,
  );
  assert.equal(await api('/send/' + bId, 'x'.repeat(16001)), 413);
  await card('Rules').click();
  await p.getByText('private-1', { exact: true }).waitFor();
  assert(!/private-[023]/.test(await p.locator('main').innerText()));
  await p.fill('textarea', 'check activity');
  await p.click('#composer button');
  await p.locator('#draft').getByText('Received: check activity').waitFor();
  await b.expect(/check activity/);
  await p.locator('#workActivity').getByText('Pi is working').waitFor();
  assert(await p.evaluate(() => {
    const status = document.querySelector('#activityAnnouncement');
    return status && status.getAttribute('role') === 'status' &&
      !status.closest('[hidden]') && [...document.querySelectorAll('#live [role=status]')].filter((node) => !node.closest('[hidden]')).length === 1 &&
      !document.querySelector('#activityToggle').contains(status) &&
      status.textContent === document.querySelector('#activitySummary').textContent;
  }), 'a standalone live status announces the visible summary');
  await p.evaluate(() => {
    window.activityMutations = 0;
    window.activityNode = document.querySelector('#activitySummary').firstChild;
    if (!window.activityNode || window.activityNode.nodeType !== Node.TEXT_NODE) throw Error('summary must have a real text node');
    window.activityObserver = new MutationObserver((records) => window.activityMutations += records.length);
    window.activityObserver.observe(document.querySelector('#workActivity'), { childList: true, subtree: true, characterData: true });
    window.activityObserver.observe(document.querySelector('#activityAnnouncement'), { childList: true, subtree: true, characterData: true });
  });
  await p.locator('#draft').getByText('Received: check activity · streaming').waitFor();
  assert.equal(await p.evaluate(() => window.activityMutations), 0, 'unchanged aria-live content must not be replaced on stream updates');
  assert(await p.evaluate(() => window.activityNode === document.querySelector('#activitySummary').firstChild));
  await p.evaluate(() => window.activityObserver.disconnect());
  await p.fill('textarea', 'queued follow-up fixture');
  await p.click('#composer button');
  await p.getByText('Submitted as follow-up', { exact: true }).waitFor();
  assert.equal(await p.locator('main article').filter({ hasText: 'queued follow-up fixture' }).count(), 0, 'queued is not received');
  await p.locator('main article.user').filter({ hasText: 'queued follow-up fixture' }).locator('.receipt').getByText('Received by Pi').waitFor();
  await p.locator('main article.assistant').getByText('Received: queued follow-up fixture — done.').waitFor();
  await p.locator('#workActivity').waitFor({ state: 'hidden' });
  await p.click('#sessions');
  await card('Web Client').click();
  await p.getByText('private-3', { exact: true }).waitFor();
  assert.equal(await p.locator('main').getByText('queued follow-up fixture').count(), 0, 'receipt stays in its session');
  await p.click('#sessions');
  await card('Rules').click();
  await p.locator('main article.user').filter({ hasText: 'queued follow-up fixture' }).locator('.receipt').getByText('Received by Pi').waitFor();
  await p.reload();
  await p.locator('main article.user').filter({ hasText: 'queued follow-up fixture' }).locator('.receipt').getByText('Received by Pi').waitFor();
  await p.locator('main article.user').filter({ hasText: 'queued follow-up fixture' }).scrollIntoViewIfNeeded();
  await p.screenshot({ path: '.superpowers/receipt.png' });
  console.log('PASS stable live region and queued follow-up receipt, session isolation and replay');
  const long = Array.from({ length: 80 }, (_, i) => 'paragraph ' + i).join('\n\n');
  await p.fill('textarea', long);
  await p.click('#composer button');
  await p.locator('main').getByText('paragraph 79 — done.').waitFor();
  await p.fill('textarea', 'draft for Rules');
  await p.evaluate(() => scrollTo(0, 420));
  await p.click('#sessions');
  await card('Web Client').click();
  await p.getByText('private-3', { exact: true }).waitFor();
  assert.equal(await p.inputValue('textarea'), '');
  await p.fill('textarea', 'web draft');
  await p.click('#sessions');
  await card('Rules').click();
  await p.getByText('private-1', { exact: true }).waitFor();
  assert.equal(await p.inputValue('textarea'), 'draft for Rules');
  assert(Math.abs((await p.evaluate(() => scrollY)) - 420) < 4);
  console.log('PASS waiting, streaming, working, isolated transcripts, drafts and scroll');
  const firstPage = '# First page\n\n[Studio](https://example.org/studio)\n\n```mermaid\nflowchart TD\n A[Rules] --> B[Phone]\n```\n\n## Current\n\nOriginal current status.\n\n## Evidence\n\nThe evidence sentence stays pinned.\n';
  const first = await save(b.id, 'new', firstPage, 'Initial');
  await p.click('#openArtifact');
  await p.frameLocator('iframe').locator('svg').waitFor();
  await p.locator('#openMap').waitFor();
  const { publish } = await import('./shape.mjs');

  const html = readFileSync('examples/preview.html', 'utf8');
  const v1 = await publish(b.id, 'new', html, 'Preview walkthrough');
  assert.equal(await api('/map/' + bId, null, false), 401);
  await p.click('#openMap');
  await p.locator('[data-panel="preview"]').click();
  await p.locator('.shape [data-anchor="document"]').click();
  await p.locator('#neighbors button').filter({ hasText: 'Reader' }).click();
  assert.match(await p.innerText('#selection'), /Document.*Reader/s);
  assert.equal(await p.locator('.shape .lit').count(), 3);
  assert(
    await p.locator('.shape').evaluate((el) => el.getBoundingClientRect().width <= innerWidth),
    'map fits the phone viewport',
  );
  assert(
    Number(
      await p
        .locator('.shape .dim')
        .first()
        .evaluate((el) => getComputedStyle(el).opacity),
    ) < 0.5,
    'unrelated boxes actually dim',
  );
  await p.locator('#drawing').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await p.screenshot({ path: '.superpowers/focused.png' });
  // Guard against duplicated user messages; individual message contents are asserted elsewhere.
  assert.equal(await p.locator('main article.user').count(), launchTest ? 5 : 4);
  await p.fill('#question', 'Why does this go through here?');
  await p.screenshot({ path: '.superpowers/selection.png' });

  // The real route and SVG selection remain usable alongside the same conversation on desktop.
  const wide = await browser.newPage({ viewport: { width: 800, height: 800 }, ignoreHTTPSErrors: true });
  wide.setDefaultTimeout(6500);
  wide.on('pageerror', (e) => errors.push(e.message));
  await wide.goto(url);
  await wide.evaluate((access) => sessionStorage.setItem('access', access), token);
  await wide.reload();
  await wide.locator('.session').filter({ hasText: 'Rules' }).click();
  await wide.getByText('private-1', { exact: true }).waitFor();
  const wrappingDraft = 'A wrapping draft with enough words to occupy more lines in the narrower desktop chat column than in this single view.';
  await wide.fill('#composer textarea', wrappingDraft);
  const narrowDraftHeight = await wide.locator('#composer textarea').evaluate((el) => el.getBoundingClientRect().height);
  await wide.click('#openArtifact');
  await wide.locator('#document h1').waitFor();
  assert(!(await wide.isVisible('#composer textarea')), 'Page hides chat in narrow view');
  await wide.setViewportSize({ width: 1280, height: 800 });
  await wide.waitForFunction(() => !document.querySelector('#live').hidden);
  const draftSize = await wide.locator('#composer textarea').evaluate((el) => {
    const height = el.getBoundingClientRect().height, old = el.style.height;
    el.style.height = 'auto';
    const required = el.scrollHeight + 3;
    el.style.height = old;
    return { height, required };
  });
  assert(draftSize.required > narrowDraftHeight + 5, 'draft wraps onto additional lines in split view');
  assert(Math.abs(draftSize.height - draftSize.required) < 3, `revealed draft is remeasured: ${JSON.stringify(draftSize)}`);
  assert.equal(await wide.inputValue('#composer textarea'), wrappingDraft);
  await wide.fill('#composer textarea', 'desktop Rules draft\nsecond line\nthird line');
  await wide.frameLocator('#document iframe').locator('svg').waitFor();
  assert(await wide.isVisible('#composer textarea'), 'conversation stays visible beside Page');
  await wide.screenshot({ path: '.superpowers/desktop-page.png' });
  await wide.click('#openMap');
  await wide.locator('[data-panel="preview"]').click();
  await wide.locator('.shape [data-anchor="document--reader"]').click();
  assert.match(await wide.innerText('#selection'), /Document.*Reader/s);
  await wide.fill('#question', 'Desktop connection draft');
  // Adjust the split in place without disturbing the real map selection or drafts.
  const divider = wide.getByRole('separator', { name: 'Resize conversation and work panes' });
  const resetSplit = wide.getByRole('button', { name: 'Reset split' });
  const chatWidth = () => wide.locator('#live').evaluate((el) => el.getBoundingClientRect().width);
  // Review regressions: long synthetic content makes reflow observable in a real split.
  await divider.focus();
  await divider.press('End');
  const reviewDraft = 'A long private draft that wraps as the conversation becomes narrower. '.repeat(2);
  await wide.fill('#composer textarea', reviewDraft);
  const reviewStart = await wide.evaluate(() => {
    const article = document.createElement('article');
    article.id = 'splitFollowFixture';
    for (let i = 0; i < 40; i++) {
      const paragraph = document.createElement('p');
      paragraph.textContent = `Paragraph ${i}: ` + 'A synthetic response with enough words to wrap differently while the divider moves. '.repeat(5);
      article.append(paragraph);
    }
    document.querySelector('main').append(article);
    chatScroll.scrollTop = chatScroll.scrollHeight;
    return { height: document.querySelector('#composer textarea').getBoundingClientRect().height, max: chatScroll.scrollHeight - chatScroll.clientHeight };
  });
  await divider.press('ArrowLeft');
  const reviewKeyboard = await wide.evaluate(() => ({ distance: chatScroll.scrollHeight - chatScroll.clientHeight - chatScroll.scrollTop }));
  await divider.press('End');
  await wide.evaluate(() => {
    chatScroll.scrollTop = chatScroll.scrollHeight;
    window.splitWrites = [];
    window.originalSplitSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (this === localStorage && key === 'companion.splitWidth') window.splitWrites.push(value);
      return window.originalSplitSetItem.call(this, key, value);
    };
  });
  const reviewBox = await divider.boundingBox();
  await wide.mouse.move(reviewBox.x + reviewBox.width / 2, reviewBox.y + reviewBox.height / 2);
  await wide.mouse.down();
  await wide.mouse.move(reviewBox.x + reviewBox.width / 2 - 520, reviewBox.y + reviewBox.height / 2, { steps: 4 });
  const duringDrag = await wide.evaluate(() => {
    const draft = document.querySelector('#composer textarea');
    const height = draft.getBoundingClientRect().height, old = draft.style.height;
    draft.style.height = 'auto';
    const required = draft.scrollHeight + 3;
    draft.style.height = old;
    return { writes: splitWrites.length, height, required, distance: chatScroll.scrollHeight - chatScroll.clientHeight - chatScroll.scrollTop };
  });
  await wide.mouse.up();
  const afterDrag = await wide.evaluate(() => {
    transcript({ append: { role: 'assistant', text: 'Synthetic follow check' } });
    return { writes: splitWrites.length, distance: chatScroll.scrollHeight - chatScroll.clientHeight - chatScroll.scrollTop,
      stored: localStorage.getItem('companion.splitWidth') };
  });
  await divider.press('End');
  const readerBefore = await wide.evaluate(() => {
    const marker = splitFollowFixture.children[20];
    chatScroll.scrollTop += marker.getBoundingClientRect().top - chatScroll.getBoundingClientRect().top - 8;
    return marker.getBoundingClientRect().top - chatScroll.getBoundingClientRect().top;
  });
  const narrowedBox = await divider.boundingBox();
  await wide.mouse.move(narrowedBox.x + narrowedBox.width / 2, narrowedBox.y + narrowedBox.height / 2);
  await wide.mouse.down();
  await wide.mouse.move(narrowedBox.x + narrowedBox.width / 2 - 400, narrowedBox.y + narrowedBox.height / 2, { steps: 4 });
  await wide.mouse.up();
  const readerAfter = await wide.evaluate(() => {
    const position = () => splitFollowFixture.children[20].getBoundingClientRect().top - chatScroll.getBoundingClientRect().top;
    const afterResize = position();
    transcript({ append: { role: 'assistant', text: 'Synthetic reader check' } });
    return { afterResize, afterOutput: position() };
  });
  const modifiers = await wide.evaluate(() => {
    const results = [];
    for (const modifier of ['altKey', 'ctrlKey', 'metaKey', 'shiftKey']) {
      for (const key of ['ArrowLeft', 'ArrowRight', 'Home', 'End']) {
        const before = live.getBoundingClientRect().width;
        const event = new KeyboardEvent('keydown', { key, [modifier]: true, bubbles: true, cancelable: true });
        splitDivider.dispatchEvent(event);
        results.push({ modifier, key, prevented: event.defaultPrevented, before, after: live.getBoundingClientRect().width });
      }
    }
    Storage.prototype.setItem = window.originalSplitSetItem;
    document.querySelector('#splitFollowFixture').remove();
    for (const article of document.querySelectorAll('main article'))
      if (['Synthetic follow check', 'Synthetic reader check'].includes(article.textContent)) article.remove();
    return results.filter((r) => r.prevented || Math.abs(r.before - r.after) > 1);
  });
  const reviewFailures = [];
  if (!(reviewStart.max > 300 && reviewKeyboard.distance < 2 && duringDrag.distance < 2 && afterDrag.distance < 2)) reviewFailures.push('bottom-follow lost on narrowing or subsequent output');
  if (!(duringDrag.height > reviewStart.height + 5 && Math.abs(duringDrag.height - duringDrag.required) < 3)) reviewFailures.push('draft was not remeasured after narrowing');
  if (Math.abs(readerBefore - readerAfter.afterResize) >= 4 || Math.abs(readerBefore - readerAfter.afterOutput) >= 4) reviewFailures.push('reader scrolled up moved during resize');
  if (duringDrag.writes !== 0 || afterDrag.writes !== 1 || !afterDrag.stored) reviewFailures.push('drag must persist once at completion, never per pointermove');
  if (modifiers.length) reviewFailures.push('modified keys were consumed or resized');
  console.log('split review regression measurements', JSON.stringify({ reviewStart, reviewKeyboard, duringDrag, afterDrag, readerBefore, readerAfter, modifiers }));
  assert.deepEqual(reviewFailures, [], 'split review regressions');
  await resetSplit.click();
  await wide.fill('#composer textarea', 'desktop Rules draft\nsecond line\nthird line');
  console.log('PASS bottom-follow, scrolled reader, draft remeasurement, modifier shortcuts and drag persistence');
  const initialWidth = await chatWidth();
  assert(Math.abs(initialWidth - 1280 * .42) < 2, 'default matches the original split');
  const box = await divider.boundingBox();
  await wide.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await wide.mouse.down();
  await wide.mouse.move(box.x + box.width / 2 + 100, box.y + box.height / 2, { steps: 8 });
  await wide.mouse.up();
  await wide.evaluate(() => { window.splitScreenshotScroll = workspace.scrollTop; workspace.scrollTop = 0; });
  await wide.screenshot({ path: '.superpowers/pane-width-drag.png' });
  await wide.evaluate(() => { workspace.scrollTop = window.splitScreenshotScroll; });
  const draggedWidth = await chatWidth();
  assert(draggedWidth > initialWidth + 90, 'pointer drag changes conversation width');
  assert.match(await wide.innerText('#selection'), /Document.*Reader/s);
  assert.equal(await wide.inputValue('#question'), 'Desktop connection draft');
  assert.equal(await wide.inputValue('#composer textarea'), 'desktop Rules draft\nsecond line\nthird line');
  await divider.focus();
  await divider.press('ArrowLeft');
  assert(await chatWidth() < draggedWidth - 10, 'arrow keys resize the split');
  await divider.press('Home');
  assert(await chatWidth() >= 359 && await chatWidth() <= 362, 'Home clamps conversation to its minimum');
  await divider.press('End');
  assert((await wide.locator('#workspace').boundingBox()).width >= 359, 'End leaves the workspace usable');
  await wide.setViewportSize({ width: 1100, height: 800 });
  const immediateResize = await wide.evaluate(() => ({ chat: live.getBoundingClientRect().width, work: workspace.getBoundingClientRect().width }));
  assert(immediateResize.chat >= 359 && immediateResize.work >= 359, `both panes stay usable before resize notification: ${JSON.stringify(immediateResize)}`);
  await wide.waitForFunction(() => splitDivider.getAttribute('aria-valuemax') === '728' && splitDivider.getAttribute('aria-valuenow') === '728');
  const settledResize = await wide.evaluate(() => ({ chat: live.getBoundingClientRect().width, work: workspace.getBoundingClientRect().width }));
  assert(settledResize.chat >= 359 && settledResize.work >= 359, `settled resize retains both minimums: ${JSON.stringify(settledResize)}`);
  await wide.setViewportSize({ width: 1280, height: 800 });
  await wide.waitForFunction(() => splitDivider.getAttribute('aria-valuemax') === '908' && splitDivider.getAttribute('aria-valuenow') === '908');
  assert((await wide.locator('#workspace').boundingBox()).width >= 359, 'restoring viewport retains usable panes');
  assert.match(await wide.innerText('#selection'), /Document.*Reader/s);
  assert.equal(await wide.inputValue('#question'), 'Desktop connection draft');
  console.log('PASS immediate and settled resize pane widths', JSON.stringify({ immediateResize, settledResize }));
  await resetSplit.click();
  assert(Math.abs(await chatWidth() - initialWidth) < 2, 'reset restores original split');
  await divider.focus();
  await divider.press('ArrowRight');
  const savedWidth = await chatWidth();
  assert.equal(await p.evaluate(() => localStorage.getItem('companion.splitWidth')), null, 'split preference stays in its browser profile');
  await wide.reload();
  await wide.locator('[data-panel="preview"]').click();
  await wide.locator('.shape [data-anchor="document--reader"]').click();
  assert(Math.abs(await chatWidth() - savedWidth) < 2, 'browser-local preference survives reload');
  await resetSplit.click();
  assert(Math.abs(await chatWidth() - initialWidth) < 2, 'reset works after reload');
  await wide.fill('#composer textarea', 'desktop Rules draft\nsecond line\nthird line');
  await wide.fill('#question', 'Desktop connection draft');
  console.log('PASS split pointer, keyboard, clamp, resize, reset, persistence and selection');
  const paneGeometry = await wide.evaluate(() => {
    const chat = document.querySelector('#live').getBoundingClientRect();
    const work = document.querySelector('#workspace').getBoundingClientRect();
    return { chatRight: chat.right, workLeft: work.left, workWidth: work.width, viewport: innerWidth };
  });
  assert(paneGeometry.chatRight <= paneGeometry.workLeft && paneGeometry.workWidth < paneGeometry.viewport);
  await wide.locator('#drawing').scrollIntoViewIfNeeded();
  assert((await wide.locator('.shape').boundingBox()).width <= 400, 'small custom drawings are not blown up');
  // Preview's 360px drawing must visibly switch sizes and labels on each side of the breakpoint.
  const shapeWidth = () => wide.locator('.shape').evaluate((el) => el.getBoundingClientRect().width);
  assert.equal(await wide.innerText('#fit'), 'Fit width');
  assert(Math.abs(await shapeWidth() - 360) < 2, 'split actual drawing uses its 360px viewBox');
  await wide.click('#fit');
  assert.equal(await wide.innerText('#fit'), 'Actual size');
  assert(await shapeWidth() > 500, 'split fit width expands the preview drawing');
  await wide.setViewportSize({ width: 1099, height: 800 });
  await wide.waitForFunction(() => document.querySelector('#live').hidden);
  assert(!(await wide.isVisible('#focusWorkspace')), 'focus control is hidden below the split breakpoint');
  assert(!(await divider.isVisible()), 'divider is absent from narrow layout');
  await wide.screenshot({ path: '.superpowers/pane-width-narrow.png' });
  assert.notEqual(await wide.locator('#workarea').evaluate((el) => getComputedStyle(el).display), 'grid', 'narrow workspace is not split');
  assert.equal(await wide.innerText('#fit'), 'Actual size');
  const narrowFit = await shapeWidth();
  assert(narrowFit > 900 && narrowFit < 1100, `narrow fit follows workspace width: ${narrowFit}`);
  await wide.click('#fit');
  assert.equal(await wide.innerText('#fit'), 'Fit width');
  assert(Math.abs(await shapeWidth() - 1200) < 2, 'narrow actual size is 1200px');
  await wide.setViewportSize({ width: 1100, height: 800 });
  await wide.waitForFunction(() => !document.querySelector('#live').hidden);
  assert(await wide.isVisible('#focusWorkspace'), 'focus control is visible at the split breakpoint');
  assert.equal(await wide.locator('#workarea').evaluate((el) => getComputedStyle(el).display), 'grid', 'workspace is split at the breakpoint');
  assert.equal(await wide.innerText('#fit'), 'Actual size');
  assert(await shapeWidth() > 500 && await shapeWidth() < 700, 'split fit ignores narrow actual class');
  await wide.click('#fit');
  assert.equal(await wide.innerText('#fit'), 'Fit width');
  assert(Math.abs(await shapeWidth() - 360) < 2, 'split actual returns to 360px');
  await wide.setViewportSize({ width: 1280, height: 800 });
  await wide.screenshot({ path: '.superpowers/desktop-map.png' });
  // A real failed synthetic update must not block selection or drafts in split view.
  await b.type('Exercise activity failure');
  await wide.locator('#activitySummary').getByText(/Page update failed/).waitFor();
  await b.expect(/Activity fixture finished/);
  assert(!/private fixture/.test(await wide.locator('#workActivity').textContent()));
  await wide.locator('.shape [data-anchor="reader"]').click();
  const connection = wide.locator('.shape [data-anchor="document--reader"]');
  await connection.focus();
  await connection.press('Enter');
  assert.match(await wide.innerText('#selection'), /Document.*Reader/s);
  assert.equal(await wide.inputValue('#question'), 'Desktop connection draft');
  assert.equal(await wide.inputValue('#composer textarea'), 'desktop Rules draft\nsecond line\nthird line');
  await checkActivityFollow(wide, b, 'wide');
  const widePosition = await wide.evaluate(() => { scrollChat(100); return chatTop(); });
  await wide.click('#activityToggle');
  assert.equal(await wide.getAttribute('#activityToggle', 'aria-expanded'), 'true');
  assert.equal(await wide.evaluate(() => chatTop()), widePosition);
  assert.equal(await wide.inputValue('#composer textarea'), 'desktop Rules draft\nsecond line\nthird line');
  await wide.screenshot({ path: '.superpowers/desktop-map-activity.png' });
  await wide.click('#activityToggle');
  assert.equal(await wide.getAttribute('#activityToggle', 'aria-expanded'), 'false');
  await wide.evaluate(() => transcript({ activity: {
    active: Array.from({ length: 80 }, (_, i) => `Tool ${i + 1}`), latest: 'Page update failed',
  } }));
  const composerInView = await wide.locator('#composer textarea').evaluate((el) => {
    const rect = el.getBoundingClientRect();
    return rect.top >= 0 && rect.bottom <= innerHeight;
  });
  assert(composerInView, 'many concurrent activity labels do not push the split composer offscreen');
  await wide.evaluate(() => transcript({ activity: { active: [], latest: 'Page update failed' } }));
  const independent = await wide.evaluate(async () => {
    const chat = document.querySelector('#chatScroll'), work = document.querySelector('#workspace');
    chat.scrollTop = 200; work.scrollTop = 150;
    await new Promise(requestAnimationFrame);
    const before = work.scrollTop;
    chat.scrollTop = 300;
    await new Promise(requestAnimationFrame);
    return { chat: chat.scrollTop, work: work.scrollTop, before };
  });
  assert(independent.chat > 0 && independent.work > 0 && independent.work === independent.before, 'panes scroll independently');
  const beforeSplitScroll = await wide.evaluate(() => ({ chat: chatScroll.scrollTop, work: workspace.scrollTop }));
  await wide.evaluate(() => splitDivider.focus({ preventScroll: true }));
  await divider.press('ArrowLeft');
  const afterSplitScroll = await wide.evaluate(() => ({ chat: chatScroll.scrollTop, work: workspace.scrollTop }));
  assert(Math.abs(beforeSplitScroll.chat - afterSplitScroll.chat) < 2 && Math.abs(beforeSplitScroll.work - afterSplitScroll.work) < 2, `adjustment preserves pane scroll: ${JSON.stringify({beforeSplitScroll, afterSplitScroll})}`);
  assert.match(await wide.innerText('#selection'), /Document.*Reader/s);
  const sessionSplitWidth = await chatWidth();
  // Exercise focus through real navigation and a session switch with a multiline draft.
  const focusBefore = await wide.evaluate(async () => {
    const chat = document.querySelector('#chatScroll');
    chat.scrollTop = 300;
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    return { top: chat.scrollTop, max: chat.scrollHeight - chat.clientHeight, height: document.querySelector('#composer textarea').getBoundingClientRect().height };
  });
  assert(focusBefore.top > 0 && focusBefore.top < focusBefore.max - 100, 'focus regression starts at a non-bottom position');
  const focusStyle = await wide.locator('#focusWorkspace').evaluate((el) => getComputedStyle(el).backgroundColor);
  const backStyle = await wide.locator('#backChat').evaluate((el) => getComputedStyle(el).backgroundColor);
  assert.equal(focusStyle, backStyle, 'focus toggle uses secondary navigation styling');
  await wide.evaluate(() => {
    window.hiddenChatReads = [];
    const live = document.querySelector('#live');
    for (const [element, properties] of [
      [document.querySelector('#chatScroll'), ['scrollTop', 'scrollHeight', 'clientHeight']],
      [document.querySelector('#composer textarea'), ['scrollHeight']],
    ]) {
      for (const property of properties) {
        const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, property);
        Object.defineProperty(element, property, {
          configurable: true,
          get() {
            if (getComputedStyle(live).display === 'none') window.hiddenChatReads.push(property);
            return descriptor.get.call(this);
          },
          set: descriptor.set && function (value) { descriptor.set.call(this, value); },
        });
      }
    }
  });
  await wide.click('#focusWorkspace');
  assert.notEqual(await wide.locator('#focusWorkspace').evaluate((el) => getComputedStyle(el).backgroundColor), focusStyle, 'pressed focus state is visually distinct');
  assert(!(await wide.isVisible('#composer textarea')));
  assert(!(await divider.isVisible()), 'focus mode hides the divider');
  await wide.click('#openPage');
  await wide.locator('#document h1').waitFor();
  await wide.setViewportSize({ width: 1099, height: 800 });
  await wide.waitForFunction(() => document.querySelector('#live').hidden);
  await wide.setViewportSize({ width: 1100, height: 800 });
  await wide.waitForFunction(() => !document.querySelector('#live').hidden);
  assert(!(await wide.isVisible('#composer textarea')), 'focus keeps chat hidden across breakpoint');
  assert.deepEqual(await wide.evaluate(() => window.hiddenChatReads), [], 'focused resize never reads hidden conversation dimensions');
  await wide.setViewportSize({ width: 1280, height: 800 });
  // Reconnect the real session stream while the conversation is hidden.
  await wide.evaluate(async () => {
    chatStream.abort();
    const controller = (chatStream = new AbortController());
    const original = transcript;
    let timer;
    try {
      await new Promise((resolve, reject) => {
        transcript = (data, skipDraft, signal) => {
          try { return original(data, skipDraft); }
          finally { if (signal === controller.signal && Array.isArray(data.history)) resolve(); }
        };
        timer = setTimeout(() => reject(Error('new session snapshot timed out')), 6000);
        stream(active, controller.signal);
      });
    } finally {
      clearTimeout(timer);
      transcript = original;
    }
  });
  await wide.click('#focusWorkspace');
  assert.deepEqual(await wide.evaluate(() => window.hiddenChatReads), [], 'hidden conversation dimensions are never read');
  const focusAfter = await wide.evaluate(() => ({
    top: document.querySelector('#chatScroll').scrollTop,
    height: document.querySelector('#composer textarea').getBoundingClientRect().height,
  }));
  await wide.evaluate(async () => {
    document.querySelector('#chatScroll').scrollTop = 300;
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
  });
  await wide.click('#focusWorkspace');
  await wide.click('#sessions');
  await wide.locator('.session').filter({ hasText: 'Web Client' }).click();
  await wide.getByText('private-3', { exact: true }).waitFor();
  await wide.click('#sessions');
  await wide.locator('.session').filter({ hasText: 'Rules' }).click();
  await wide.getByText('private-1', { exact: true }).waitFor();
  const switchTop = await wide.evaluate(() => scrollY);
  assert.deepEqual(await wide.evaluate(() => window.hiddenChatReads), [], 'session switching never reads hidden conversation dimensions');
  const focusErrors = [];
  if (Math.abs(focusAfter.height - focusBefore.height) >= 3) focusErrors.push(`composer height ${focusBefore.height} -> ${focusAfter.height}`);
  if (Math.abs(focusAfter.top - focusBefore.top) >= 5) focusErrors.push(`navigation scroll ${focusBefore.top} -> ${focusAfter.top}`);
  if (Math.abs(switchTop - focusBefore.top) >= 5) focusErrors.push(`session scroll ${focusBefore.top} -> ${switchTop}`);
  assert.deepEqual(focusErrors, [], 'focus navigation and session switch preserve composer and scroll');
  assert.equal(await wide.inputValue('#composer textarea'), 'desktop Rules draft\nsecond line\nthird line');
  await wide.click('#openArtifact');
  await wide.click('#openMap');
  await wide.locator('[data-panel="preview"]').click();
  await wide.locator('.shape [data-anchor="document--reader"]').click();
  assert(await wide.isVisible('#focusWorkspace'), 'focus control is displayed in split view');
  assert(Math.abs(await chatWidth() - sessionSplitWidth) < 2, 'width preference survives session switching');
  await resetSplit.click();
  const positions = await wide.evaluate(async () => {
    const chat = document.querySelector('#chatScroll'), work = document.querySelector('#workspace');
    chat.scrollTop = 250; work.scrollTop = 160;
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    return { chat: chat.scrollTop, work: work.scrollTop, saved: views.get(active).position };
  });
  assert(Math.abs(positions.chat - 250) < 5 && Math.abs(positions.saved - positions.chat) > 5, 'resize starts at a distinct unsaved chat location');
  await wide.setViewportSize({ width: 390, height: 820 });
  await wide.waitForFunction(() => document.querySelector('#live').hidden);
  assert(!(await wide.isVisible('#composer textarea')));
  assert(Math.abs((await wide.evaluate(() => scrollY)) - positions.work) < 5, 'workspace location survives narrow resize');
  assert.equal(await wide.inputValue('#question'), 'Desktop connection draft');
  await wide.setViewportSize({ width: 1280, height: 800 });
  await wide.waitForFunction(() => !document.querySelector('#live').hidden);
  assert(await wide.isVisible('#composer textarea'));
  const restored = await wide.evaluate(() => ({ chat: document.querySelector('#chatScroll').scrollTop, work: document.querySelector('#workspace').scrollTop }));
  assert(Math.abs(restored.chat - positions.chat) < 5 && Math.abs(restored.work - positions.work) < 5, 'pane locations survive round-trip resize');
  assert.equal(await wide.inputValue('#composer textarea'), 'desktop Rules draft\nsecond line\nthird line');
  assert.equal(await wide.inputValue('#question'), 'Desktop connection draft');
  assert.match(await wide.innerText('#selection'), /Document.*Reader/s);
  await wide.click('#askPoint');
  await wide.locator('main article.assistant').last().getByText(/Desktop connection draft/).waitFor();
  assert.match(await wide.innerText('#selection'), /Document.*Reader/s);
  assert(await wide.isVisible('#composer textarea'));
  await wide.fill('#question', 'Unsent Rules-only question');
  await wide.click('#sessions');
  await wide.locator('.session').filter({ hasText: 'Web Client' }).click();
  await wide.getByText('private-3', { exact: true }).waitFor();
  assert(!(await wide.locator('main').innerText()).includes('Desktop connection draft'));
  assert.equal(await wide.inputValue('#composer textarea'), '');
  await wide.click('#openArtifact');
  await wide.click('#openMap');
  await wide.getByText('No shape map in this session yet.').waitFor();
  assert(!(await wide.isVisible('#question')));
  await wide.click('#sessions');
  await wide.locator('.session').filter({ hasText: 'Rules' }).click();
  await wide.getByText('private-1', { exact: true }).waitFor();
  assert.equal(await wide.inputValue('#composer textarea'), 'desktop Rules draft\nsecond line\nthird line');
  await wide.click('#openArtifact');
  await wide.click('#openMap');
  await wide.locator('[data-panel="preview"]').click();
  await wide.locator('.shape [data-anchor="document--reader"]').click();
  assert.equal(await wide.inputValue('#question'), 'Unsent Rules-only question');
  await wide.close();
  console.log('PASS desktop split Page/map, SVG connection, resize, focus, draft and session isolation');

  await p.click('#askPoint');
  await p
    .locator('main article.assistant')
    .last()
    .getByText(/Why does this go through here/)
    .waitFor();
  const answer = await p.locator('main article.assistant').last().innerText();
  for (const term of [v1, 'Document', 'Reader', 'preview', 'Why does this go through here?'])
    assert(answer.includes(term), term);
  assert.equal(await p.inputValue('textarea:first-of-type >> nth=0'), 'draft for Rules');
  await p.locator('.pointRef').last().click();
  await p.fill('#question', secondQuestion);
  await p.click('#askPoint');
  await p.locator('main').getByText('Reply attempted.', { exact: true }).waitFor();
  const replyButton = p.locator('main article.assistant .pointRef').filter({ hasText: /^reply ·/ });
  const priorButton = p.locator('main article.assistant .pointRef').filter({ hasText: /^prior exchange ·/ });
  await replyButton.click();
  const checkMapReply = async (clarified = false) => {
    const threads = p.locator('#threads > div');
    await threads.nth(2).waitFor();
    assert.equal(await threads.count(), 3);
    assert.deepEqual(await threads.nth(0).locator('p').allTextContents(), ['Desktop connection draft']);
    assert.deepEqual(await threads.nth(1).locator('p').allTextContents(), [
      'Why does this go through here?',
      mapAnswer,
      ...(clarified ? [laterAnswer] : []),
    ]);
    assert.deepEqual(await threads.nth(2).locator('p').allTextContents(), [secondQuestion]);
    assert.equal(await p.locator('#threads draft, main article draft').count(), 0);
    assert.equal(await replyButton.count(), clarified ? 2 : 1);
    assert.equal(await p.locator('main article.assistant .pointRef + p').first().textContent(), mapAnswer);
  };
  await checkMapReply();
  await p.locator('#pointPanel').screenshot({ path: '.superpowers/map-reply.png' });
  // Replay receipts only from the paired browser stream, not from the relay or session store.
  const snapshot = () => p.evaluate(async () => {
    const res = await fetch('/events/' + active, { headers: headers() });
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let data = '';
    while (!data.includes('\n')) {
      const { done, value } = await reader.read();
      if (done) throw Error('Missing snapshot');
      data += value;
    }
    await reader.cancel();
    return JSON.parse(data.split('\n')[0]).history;
  });
  await p.evaluate((append) => transcript({ append }), (await snapshot()).find((line) => line.mapReply));
  await checkMapReply();
  await b.type('Check missing question');
  await b.expect(/Question rejected/);
  await d.type('Check unrelated question');
  await d.expect(/Question rejected/);
  await p.click('#sessions');
  await card('Rules').click();
  await replyButton.click();
  await checkMapReply();
  console.log(
    'PASS explicit answer on only the first of two map questions, reopen and reject missing or unrelated IDs',
  );
  const v2 = await publish(b.id, v1, html, 'Review map');
  await p.click('#backChat');
  await p.locator('.pointRef').last().click();
  await p.getByText(/Revision 1 · Earlier/).waitFor();
  assert(await p.isDisabled('#decidePoint'));
  const payload = JSON.stringify({
    panel: 'preview',
    anchor: 'document--reader',
    kind: 'decision',
    text: 'Do not apply this',
  });
  assert.equal(await api('/point/' + bId + '/' + v1, payload), 409);
  assert.equal(await api('/point/' + waitId + '/' + v1, payload), 404);
  assert.equal(
    await api('/point/' + bId + '/' + v2, payload.replace('document--reader', 'unknown')),
    404,
  );
  await p.click('#latest');
  await p.getByText(/Revision 2 · Current/).waitFor();
  await p.locator('[data-panel="preview"]').click();
  await p.locator('.shape [data-anchor="document--reader"]').click();
  assert.equal(await p.locator('#threads > div').count(), 0);
  await p.locator('.shape [data-anchor="reader"]').click();
  assert.equal(await p.locator('#threads > div').count(), 0);
  await b.type('Link prior exchange');
  assert.equal(await b.expect(/Link attempted|No replyId|No destination/), 'Link attempted');
  const prior = p.locator('#threads .priorExchange');
  const checkPrior = async () => {
    await prior.waitFor();
    assert.equal(await p.locator('#threads > div').count(), 1);
    assert.equal(await priorButton.count(), 1);
    assert.deepEqual(await prior.locator('p').allTextContents(), ['Why does this go through here?', mapAnswer]);
    assert.equal(await prior.locator('draft, textarea, input, form').count(), 0);
    assert.match(await prior.innerText(), /Prior exchange · context only/);
    assert.match(await prior.locator('button').innerText(), new RegExp(v1.slice(0, 7)));
  };
  await checkPrior();
  await p.locator('#pointPanel').screenshot({ path: '.superpowers/map-prior.png' });
  await b.type('Check stale link');
  await b.expect(/Stale link rejected/);
  await b.type('Check wrong panel');
  await b.expect(/Wrong panel rejected/);
  await b.type('Clarify earlier answer');
  await b.expect(/Clarification attempted/);
  await checkPrior();
  // Reorder the browser snapshot and replay the link; only one historical card should survive.
  const history = await snapshot();
  await p.evaluate((history) => transcript({ history }), history.filter((line) => line.text !== mapAnswer));
  assert.equal(await prior.count(), 0, 'A missing source reply cannot be replaced by a later one');
  await p.evaluate((lines) => {
    transcript({ history: lines.toReversed(), append: lines.find((line) => line.mapLink) });
  }, history);
  await checkPrior();
  await p.evaluate((history) => transcript({ history }), history);
  await prior.locator('button').click();
  await p.getByText(/Revision 1 · Earlier/).waitFor();
  assert(p.url().endsWith(`${v1}/preview/document--reader`));
  await checkMapReply(true);
  await p.click('#latest');
  await p.locator('[data-panel="preview"]').click();
  await p.locator('.shape [data-anchor="document--reader"]').click();
  assert.equal(await p.locator('#threads > div').count(), 0);
  console.log('PASS pinned prior exchange, stale/wrong target rejection, replay and later reply isolation');
  const legacy = `Map question · ${v2} / preview / document--reader\nDocument preview\nDocument → Reader\nContext\n\nOlder question?`;
  assert.equal(await api('/send/' + bId, legacy), 202);
  await p.locator('#threads').getByText('Older question?', { exact: true }).waitFor();
  await p.fill('#question', 'Keep the shared standing.');
  await p.click('#decidePoint');
  await p
    .locator('main article.assistant')
    .last()
    .getByText(/Keep the shared standing/)
    .waitFor();
  await p.click('#sessions');
  await card('Web Client').click();
  await p.getByText('private-3', { exact: true }).waitFor();
  assert(!/shared standing|Why does this|published copy/.test(await p.locator('main').innerText()));
  await p.click('#sessions');
  await card('Rules').click();
  if (await p.getAttribute('#activityToggle', 'aria-expanded') === 'true') await p.click('#activityToggle');
  await p.locator('.pointRef').last().click();
  await p
    .getByText('Keep the shared standing.', { exact: true })
    .filter({ visible: true })
    .first()
    .waitFor();
  await p.click('#openPage');
  await p.frameLocator('iframe').locator('svg').waitFor();
  console.log(
    'PASS linked selection, exact revision in Pi response, stale/foreign rejection, decision and chat return',
  );
  const evidence = p.locator('#document p').filter({ hasText: 'The evidence sentence stays pinned.' });
  await evidence.evaluate((el) => {
    el.scrollIntoView({ block: 'center' });
    window.getSelection().selectAllChildren(el);
  });
  await p.waitForFunction(() => document.querySelector('#commentPage').textContent === 'Quote selection');
  const evidenceTop = await evidence.evaluate((el) => el.getBoundingClientRect().top);
  const currentSection = await artifactTool(b.id, 'get_section', { name: 'Current' });
  assert.equal(currentSection.markdown, '\nOriginal current status.\n\n');
  // Direct fixture writes do not broadcast an event: this response must come from Page polling.
  const observedPoll = p.waitForResponse(async (response) => {
    if (new URL(response.url()).pathname !== '/artifact/' + bId || !response.ok()) return false;
    try { return (await response.json()).revision !== first; } catch { return false; }
  }, { timeout: 10000 });
  const updatedSection = await artifactTool(b.id, 'update_section', {
    name: 'Current', base: currentSection.base,
    markdown: '\nRevised current status from the local section tool.\n\n', summary: 'Update current section',
  });
  assert.equal(updatedSection.changed, true);
  const sectionRevision = (await read(b.id)).current;
  assert.notEqual(sectionRevision, first);
  const polled = await (await observedPoll).json();
  assert.equal(polled.revision, sectionRevision);
  assert(polled.text.includes('Revised current status from the local section tool.'));
  assert(polled.text.includes('The evidence sentence stays pinned.'));
  await p.getByText('New revision available · viewing earlier version').waitFor();
  assert.equal(await p.evaluate(() => getSelection().toString()), 'The evidence sentence stays pinned.');
  assert(Math.abs((await evidence.evaluate((el) => el.getBoundingClientRect().top)) - evidenceTop) < 4,
    'polling an unrelated section update preserves the selected reading position');
  await p.locator('#commentPage').click({ timeout: 3000 });
  assert.equal(await p.innerText('#commentQuote'), 'The evidence sentence stays pinned.');
  assert.match(await p.innerText('#commentTarget'), new RegExp(first.slice(0, 7) + '.*Earlier revision'));
  assert(await p.isDisabled('#sendComment'));
  await p.fill('#commentBody', 'Show the control case too.');
  await p.click('#closeComment');
  assert.equal(await p.inputValue('#composer textarea'), 'draft for Rules');
  await p.evaluate(() => getSelection().removeAllRanges());
  await p.locator('#document').getByText('Revised current status from the local section tool.').waitFor();
  await save(b.id, sectionRevision, '# Second page', 'Revise');
  await p.locator('#document').getByText('Second page').waitFor({ timeout: 8000 });
  await p.click('#commentPage');
  assert.match(await p.innerText('#commentTarget'), /Earlier/);
  assert.equal(await p.inputValue('#commentBody'), 'Show the control case too.');
  await p.screenshot({ path: '.superpowers/page-comment.png' });
  await p.route('**/send/' + bId, (route) => route.abort(), { times: 1 });
  await p.click('#sendComment');
  await p.locator('#commentNotice').getByText(/Delivery uncertain/).waitFor();
  assert.equal(await p.inputValue('#commentBody'), 'Show the control case too.');
  await p.click('#sendComment');
  await p.locator('#commentStatus').getByText(/Submitted/).waitFor();
  assert(await p.isVisible('#document'));
  await p.click('#backChat');
  await p.locator('main article.assistant').last().getByText(`Read ${first}: # First page`).waitFor();
  const feedback = await p.locator('main article.user').last().innerText();
  for (const term of [first, 'The evidence sentence stays pinned.', 'Show the control case too.']) assert(feedback.includes(term));
  assert(!feedback.includes('Second page'));
  assert.deepEqual(pageReads.at(-1), { revision: first, isCurrent: false, markdown: firstPage });
  console.log('PASS selected Evidence survived polled Current section update and Pi read the original revision');
  assert.equal(await p.inputValue('#composer textarea'), 'draft for Rules');
  await p.click('#openArtifact');
  await p.getByText('Second page').waitFor();
  await p.click('#commentPage');
  await p.fill('#commentBody', 'Read this whole revision.');
  await p.click('#sendComment');
  await p.locator('#commentStatus').getByText(/Submitted/).waitFor();
  await p.click('#backChat');
  await p.locator('main article.assistant').last().getByText(/Read .*: # Second page/).waitFor();
  await p.click('#openArtifact');
  await p.locator('#document').getByText('Second page').waitFor();
  console.log('PASS reviewed Page feedback, earlier revision and quote, separate chat draft');
  await p.click('#revisions');
  await p.getByText('Initial', { exact: false }).click();
  await p.locator('#document').getByText('First page').waitFor();
  assert.equal(
    await p.locator('#document a').first().getAttribute('href'),
    'https://example.org/studio',
  );

  await p.click('#backChat');
  const events = () => readFileSync(root + '/events', 'utf8').trim().split('\n');
  const submit = async (button, path) => {
    const [response] = await Promise.all([p.waitForResponse(url + path), p.click(button)]);
    return response;
  };
  const pointPath = `point/${bId}/${v2}`;
  const sendPath = `send/${bId}`;
  const ask = (text) => api('/' + pointPath, JSON.stringify({
    panel: 'preview', anchor: 'document', kind: 'question', text,
  }));
  for (const outcome of ['cancel', 'failure', 'success', 'success with a new turn']) {
    const message = 'Retry chat after ' + outcome;
    const question = 'Retry question after ' + outcome;
    const start = events().length;
    const summary = blocked('summary');
    b.reset();
    await b.type('/compact');
    const [finish] = await summary;
    await p.fill('#composer textarea', message);
    const sent = await submit('#composer button', sendPath);
    await p.click('#openArtifact');
    await p.click('#openMap');
    await p.locator('[data-panel="preview"]').click();
    await p.locator('.shape [data-anchor="document"]').click();
    await p.fill('#question', question);
    const asked = await submit('#askPoint', pointPath);
    assert.deepEqual(
      [sent.status(), asked.status(), events().slice(start)],
      [503, 503, ['session_before_compact:manual']],
      'Neither chat nor a custom map question may start a turn during /compact',
    );
    await p.locator('#pointNotice').getByText(/compact.*retry/i).waitFor();
    assert.match(await p.textContent('#result'), /compact.*retry/i);
    assert(await p.isHidden('#latest'), 'Compaction is not a stale drawing');
    assert.equal(await p.inputValue('#composer textarea'), message);
    assert.equal(await p.inputValue('#question'), question);
    if (outcome === 'cancel') {
      b.esc();
      await b.expect(/Compaction cancelled/);
    } else if (outcome === 'failure') {
      finish('length');
      await b.expect(/Compaction failed: .*token cap/);
    } else {
      const hook = blocked('compact-hook');
      finish();
      const [release] = await hook;
      assert.equal(await api('/' + sendPath, message), 503, 'Pi still awaits session_compact handlers');
      assert.equal(await ask(question), 503);
      b.reset();
      release();
      await b.expect(/Compacted from/);
    }
    assert.deepEqual(events().slice(start), [
      'session_before_compact:manual',
      outcome.startsWith('success') ? 'session_compact:manual' : 'session_compact_failed:manual',
    ]);
    // After success, start a terminal turn before the browser can observe an idle session.
    let resume;
    if (outcome === 'success with a new turn') {
      const turn = blocked('turn');
      await b.type('Hold this turn');
      [resume] = await turn;
    }
    const retry = await submit('#askPoint', pointPath);
    assert.equal(retry.status(), 202);
    const answer = p.locator('main article.assistant').getByText(question + ' — done.');
    if (!resume) await answer.waitFor();
    const chat = await submit('#composer button', sendPath);
    assert.equal(chat.status(), 202);
    if (resume) {
      assert.match(await retry.text(), /follow-up/);
      assert.match(await chat.text(), /follow-up/);
      resume();
      await answer.waitFor();
    }
    await p.getByText(`Received: ${message} — done.`, { exact: true }).waitFor();
    console.log('PASS manual compaction blocks both sends, keeps both drafts and permits retry after ' + outcome);
  }
  const threshold = blocked('summary');
  await b.type('Trigger automatic compaction');
  const [resume] = await threshold;
  assert.equal(events().at(-1), 'session_before_compact:threshold');
  assert.equal(await api('/' + sendPath, 'Chat during summary'), 202);
  assert.equal(await ask('Question during summary'), 202);
  resume();
  await p.getByText('Received: Chat during summary — done.', { exact: true }).waitFor();
  await p.locator('main article.assistant').getByText('Question during summary — done.').waitFor();
  console.log('PASS chat and map follow-ups delivered during a turn and across automatic compaction');

  await p.click('#sessions');
  await card('Castle').click();
  await p.click('#openArtifact');
  await p.getByText('No document yet').waitFor();
  assert(!(await p.locator('#document').innerText()));
  console.log('PASS page isolation, diagram and revisions');
  await a.type('Only one guard joins the game');
  await a.expect(/Fixture artifacts ready/);
  const disconnected = {
    guided: false, goals: false, mapGuidance: false, explicitReply: false, contextOnly: false, tools: [],
  };
  assert.deepEqual(pagePrompts[0], { text: 'private-0', ...disconnected });
  assert.deepEqual(headingAvailability.filter(x => x.text === 'private-0' || x.text === 'Only one guard joins the game'), [
    {text:'private-0', tool:false, guidance:false},
    {text:'Only one guard joins the game', tool:true, guidance:true},
  ]);
  assert.equal(pagePrompts[1].guided, true);
  assert(pagePrompts[1].explicitReply, 'Shared guidance must explain how to attach a reply by ID');
  assert(pagePrompts[1].contextOnly, 'Shared guidance must distinguish a historical link from approval');
  assert.equal(pagePrompts[1].goals, true, 'Shared sessions need goal and blocker guidance');
  assert.deepEqual(
    pagePrompts[1].tools.sort(),
    [...pageCalls.map(([name]) => name), 'reply_to_map_question', 'link_map_exchange'].sort(),
  );
  await p.locator('#document').getByText('Two guards').waitFor({ timeout: 8000 });
  const sharedPreview = p.locator('#document img[alt="Castle screenshot detail"]');
  await sharedPreview.waitFor();
  assert.equal(await sharedPreview.evaluate((img) => img.naturalWidth), 390);
  console.log('PASS share_image receipt published through update_page and rendered without source');
  await p.click('#openMap');
  await p.locator('.shape [data-anchor="guard--game"]').click();
  await p.getByText('Patrol and play', { exact: true }).waitFor();
  await p.fill('#question', 'Which guard?');
  await p.screenshot({ path: '.superpowers/native-map.png' });
  await a.type('The guard returns after play');
  await a.expect(/Fixture map revised/);
  await p.getByText(/New revision available/).waitFor();
  assert.equal(await p.inputValue('#question'), 'Which guard?');
  assert.equal(await p.innerText('#mapTitle'), 'Patrol and play');
  await p.click('#askPoint');
  await p.locator('main').getByText('Reply attempted.', { exact: true }).waitFor();
  await a.type('Link prior exchange');
  await a.expect(/Link attempted/);
  await priorButton.click();
  await p.getByText('Return to patrol', { exact: true }).waitFor();
  assert.deepEqual(await prior.locator('p').allTextContents(), ['Which guard?', 'The guard on patrol.']);
  await a.type('Clarify guard');
  await a.expect(/Clarification attempted/);
  console.log(
    'PASS connected-only guidance, native tools, in-progress question and generated map exchange link',
  );
  await p.click('#backChat');
  await p.locator('#activitySummary').getByText('Latest observed · Map updated', { exact: true }).waitFor();
  await a.type('Exercise grouped activity');
  await p.locator('#workActivity').getByText(/Reviewing documentation/).first().waitFor();
  await p.locator('#activityDetails .activity-action').getByText('Read README.md', { exact: true }).waitFor();
  await a.expect(/Grouped activity finished/);
  assert.equal((await p.locator('#workActivity').innerText()).split('Reviewing documentation').length - 1, 1);
  assert.doesNotMatch(await p.locator('#workActivity').innerText(), /private result|public-source/);
  console.log('PASS real grouped heading, configured safe target and private result isolation');
  const toolFree = blocked('activity');
  await a.type('Follow activity stream tool-free');
  const [releaseToolFree] = await toolFree;
  await p.locator('#activitySummary').getByText('Pi is working', { exact: true }).waitFor();
  await p.locator('#activityDetails').getByText('Previous · Reviewing documentation', { exact: true }).waitFor();
  await p.locator('#activityDetails .activity-action').getByText('Read README.md', { exact: true }).waitFor();
  releaseToolFree(); await p.locator('main article.assistant').getByText('Follow activity stream tool-free complete.', { exact: false }).waitFor();
  assert(!/Reviewing documentation/.test(await p.locator('#activitySummary').innerText()));
  console.log('PASS tool-free next turn clears focus without erasing previous rows');
  await a.type('/disableheading'); await a.type('Check disabled heading');
  await p.getByText('Heading selection checked.', { exact: true }).first().waitFor();
  await a.type('/enableheading'); await a.type('Check enabled heading');
  await p.getByText('Heading selection checked.', { exact: true }).last().waitFor();
  assert.deepEqual(headingAvailability.slice(-2), [
    {text:'Check disabled heading', tool:false, guidance:false},
    {text:'Check enabled heading', tool:true, guidance:true},
  ]);
  console.log('PASS explicit Pi tool selection controls heading tool and guidance');
  await a.type('Exercise activity failure');
  await p.locator('#activitySummary').getByText(/Page update failed/).waitFor();
  assert(!/private fixture/.test(await p.locator('#workActivity').textContent()));
  await a.expect(/Activity fixture finished/);
  await a.type('Exercise activity unchanged');
  await p.locator('#activitySummary').getByText(/Page unchanged/).waitFor();
  await a.expect(/Activity fixture finished/);
  // Observe the real roster stream throughout a tool call: only changes to card state
  // should broadcast, while the session stream continues to show activity.
  await p.evaluate(async () => {
    const response = await fetch('/events', { headers: headers() });
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    window.rosterReader = reader;
    window.rosterEvents = [];
    const read = async () => {
      let pending = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        const lines = (pending + value).split('\n');
        pending = lines.pop();
        for (const line of lines) {
          const data = JSON.parse(line);
          if (data?.sessions) window.rosterEvents.push(data.sessions);
        }
      }
    };
    void read();
  });
  await p.waitForFunction(() => window.rosterEvents.length > 0);
  await a.type('Exercise activity unknown');
  await p.locator('#activityDetails').getByText('Updating the Page', { exact: true }).waitFor();
  await p.evaluate(() => {
    connected = false;
    paintActivity();
  });
  await p.locator('#workActivity').getByText('Connection lost · activity unavailable', { exact: true }).waitFor();
  await p.locator('#activityDetails').getByText('Page unchanged', { exact: true }).first().waitFor();
  await p.locator('#activityDetails').getByText('Last known recent activity', { exact: true }).waitFor();
  await p.evaluate(() => { connected = true; paintActivity(); });
  await p.locator('#activityDetails').getByText('Page update outcome unknown', { exact: true }).first().waitFor({ timeout: 9000 });
  await a.expect(/Activity fixture finished/);
  await p.waitForFunction(() => window.rosterEvents.length > 1 && !window.rosterEvents.at(-1).find((s) => s.name === 'Castle').running);
  const rosterEvents = await p.evaluate(async () => {
    await window.rosterReader.cancel();
    return window.rosterEvents;
  });
  assert(rosterEvents.every((sessions) => sessions.every((s) => !('tools' in s))), 'roster omits tool state');
  for (let i = 1; i < rosterEvents.length; i++)
    assert.notDeepEqual(rosterEvents[i], rosterEvents[i - 1], 'unchanged card state must not rebroadcast');
  await p.setViewportSize({ width: 320, height: 700 });
  await checkActivityFollow(p, a, 'phone');
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await p.locator('#workActivity').scrollIntoViewIfNeeded();
  await p.click('#activityToggle');
  await p.fill('#composer textarea', 'activity draft retained');
  const beforeToggle = await p.evaluate(() => chatTop());
  await p.click('#activityToggle');
  assert.equal(await p.getAttribute('#activityToggle', 'aria-expanded'), 'false');
  assert.equal(await p.inputValue('#composer textarea'), 'activity draft retained');
  assert.equal(await p.evaluate(() => chatTop()), await p.evaluate((before) => Math.min(before, document.documentElement.scrollHeight - innerHeight), beforeToggle), 'scroll stays put unless clamped at the new bottom');
  await p.screenshot({ path: '.superpowers/activity-collapsed-320.png' });
  await p.locator('#activityToggle').focus();
  await p.locator('#activityToggle').press('Enter');
  assert.equal(await p.getAttribute('#activityToggle', 'aria-expanded'), 'true');
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert(await p.locator('#activityDetails .activity-action').first().evaluate((el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }), 'newest action is visible above the composer');
  await p.locator('#activityDetails li').first().scrollIntoViewIfNeeded();
  assert(await p.locator('#activityDetails li').first().isVisible(), 'recent history remains reachable');
  await p.screenshot({ path: '.superpowers/activity-expanded-320.png' });
  // Replay untrusted state, then restore the real session snapshot; only fixed labels may render.
  await p.click('#activityToggle');
  assert.equal(await p.getAttribute('#activityToggle', 'aria-expanded'), 'false');
  const activitySnapshot = await p.evaluate(() => structuredClone(workActivity));
  await p.evaluate(() => transcript({ activity: { active: ['Tool 1', 'secret tool /private'], latest: 'private result', recent: ['Tool finished', 'private result', 'Page updated'] } }));
  assert(!/private/.test(await p.locator('#workActivity').textContent()));
  assert.equal(await p.locator('#activityAnnouncement').textContent(), '1 activity in progress');
  await p.evaluate((saved) => transcript({ activity: saved }), activitySnapshot);
  await p.click('#activityToggle');
  assert.equal(await p.getAttribute('#activityToggle', 'aria-expanded'), 'true');
  assert.equal(await p.locator('#activityDetails').isVisible(), true);
  await p.click('#sessions');
  await card('Rules').click();
  assert.equal(await p.getAttribute('#activityToggle', 'aria-expanded'), 'true');
  assert.equal(await p.locator('#activityDetails').evaluate((el) => el.hidden), false);
  assert(!/Page update outcome unknown/.test(await p.locator('#workActivity').textContent()), 'other session does not inherit activity');
  await p.click('#sessions');
  await card('Castle').click();
  await p.waitForFunction(() => document.querySelector('#composer textarea').value === 'activity draft retained');
  await p.fill('#composer textarea', '');
  await p.setViewportSize({ width: 390, height: 820 });
  console.log('PASS activity Map updated, Page failure, unchanged and lost acknowledgement unknown, safe labels and 320px screenshot');
  // The Pi clone copies its branch but gets a new session ID. Enrollment must still be explicit.
  a.reset();
  await a.type('/clone');
  await card('Rules').waitFor();
  await sleep(1500);
  assert.equal(await p.locator('.session').count(), 3);
  await a.type('/probe');
  const cloneId = (await a.expect(/SESSION=[a-f0-9-]+/)).slice(8);
  assert.notEqual(cloneId, a.id);
  a.reset(); await a.type('/toolprobe');
  const cloneBeforeTurn = await a.expect(/TOOLPROBE=[01]{4}/);
  a.reset(); await a.type('Before clone join');
  await a.expect(/Received: Before clone join — done/);
  a.reset(); await a.type('/toolprobe');
  const cloneAfterTurn = await a.expect(/TOOLPROBE=[01]{4}/);
  assert.deepEqual(pagePrompts.at(-1), { text: 'Before clone join', ...disconnected });
  a.reset(); await a.type('/join');
  await a.expect(/Joined Companion dashboard/);
  a.reset(); await a.type('/toolprobe');
  const cloneAfterJoin = await a.expect(/TOOLPROBE=[01]{4}/);
  console.log('Clone active tool flags (link, reply, get, update):', cloneBeforeTurn, cloneAfterTurn, cloneAfterJoin);
  await card('Castle').click();
  await p.click('#openArtifact');
  await p.locator('#document').getByText('Two guards').waitFor();
  await p.click('#backChat');
  const inherited = await snapshot();
  assert.deepEqual([
    inherited.filter((line) => line.mapQuestion).length,
    inherited.filter((line) => line.mapReply).length,
    inherited.filter((line) => line.mapLink).length,
  ], [1, 2, 1], 'A clone can still navigate its branch’s original question, replies and prior link');
  await priorButton.click();
  await p.getByText('Return to patrol', { exact: true }).waitFor();
  assert.deepEqual(await prior.locator('p').allTextContents(), ['Which guard?', 'The guard on patrol.']);
  await a.type('Check inherited link');
  await a.expect(/Link rejected/);
  assert.deepEqual(cloneAvailability.at(-1), {link:true,reply:true,get:true,update:true,guidance:true},
    'the first connected turn restores only the configured tool selection and guidance');
  await a.type('Check inherited question');
  await a.expect(/Question rejected/);
  assert.equal(await priorButton.count(), 1);
  await prior.locator('button').click();
  await p.getByText('Patrol and play', { exact: true }).waitFor();
  assert.deepEqual(await p.locator('#threads p').allTextContents(), [
    'Which guard?', 'The guard on patrol.', laterAnswer,
  ]);
  await p.fill('#question', 'Who is next?');
  await p.click('#askPoint');
  await p.locator('main').getByText('Child reply attempted.', { exact: true }).waitFor();
  assert.equal(await replyButton.count(), 3);
  await replyButton.last().click();
  await p.getByText('Patrol and play', { exact: true }).waitFor();
  assert.deepEqual(await p.locator('#threads > div').last().locator('p').allTextContents(), [
    'Who is next?', 'The next patrol.',
  ]);
  console.log('PASS /clone navigates inherited exchanges read-only; replies target only new child questions');
  a.child.stdin.write('\x03');
  await sleep(150);
  a.child.stdin.write('\x03');
  await card('Rules').waitFor();
  assert.equal(await p.locator('.session').count(), 3);
  await sleep(650);
  assert.notEqual(a.child.exitCode, null, 'first Pi process exited');
  await card('Rules').click();
  await p.fill('textarea', 'survived');
  await p.click('#composer button');
  await p.getByText('Received: survived — done.').waitFor();
  b.reset();
  await b.type('/reload');
  await b.expect(/Rejoined Companion/);
  await card('Rules').click();
  const rejoinedId = await card('Rules').getAttribute('data-id');
  assert.notEqual(rejoinedId, bId);
  await priorButton.click();
  await checkPrior();
  await p.reload();
  await checkPrior();
  await prior.locator('button').click();
  await checkMapReply(true);
  console.log('PASS map replies and prior exchange restored once after Pi and browser reload');
  await b.type('/new');
  await card('Web Client').waitFor();
  assert.equal(await api('/send/' + rejoinedId, 'not delivered'), 410);
  assert.equal(await api('/artifact/' + rejoinedId), 410);
  await p.reload();
  await card('Web Client').waitFor();
  assert.equal(await p.locator('.session').count(), 2);
  await p.screenshot({ path: root + '/shot.png' });
  await d.type('Show the castle screenshot');
  await d.expect(/Inspect castle/);
  await card('Web Client').click();
  await p.getByText('private-3', { exact: true }).waitFor();
  await p.locator('#cameraFile').setInputFiles(root + '/shot.png');
  await p.locator('#attachment img').waitFor();
  await p.fill('#composer textarea', 'From my camera after restart');
  await p.click('#composer button');
  await p
    .getByText('Camera image received', { exact: true })
    .waitFor()
    .catch(async (error) => {
      console.error(
        'Delivery:',
        await p.innerText('#result'),
        'images:',
        await p.locator('main article.user .photo').count(),
        'last:',
        (await p.locator('main article').last().innerText()).slice(0, 150),
      );
      throw error;
    });
  await p.click('#sessions');
  rmSync(root + '/shot.png');
  c.reset();
  d.reset();
  await c.type('/remote shutdown');
  await sleep(1600);
  await assert.rejects(p.request.get(url));
  await c.type('/remote status');
  await c.expect(/waiting for Companion/);
  await d.type('/remote connect 127.0.0.1');
  const resumedPin = (await d.expect(/PIN: [0-9]{10}/)).slice(5);
  await c.expect(/Rejoined Companion/);
  await p.goto(url);
  await p.fill('#pin', resumedPin);
  await p.click('#pair button[type=submit]');
  await p.locator('.session').nth(1).waitFor();
  assert.equal(await p.locator('.session').count(), 2);
  await p.locator('.session').filter({ hasText: 'Web Client' }).click();
  await p.getByText('private-3', { exact: true }).waitFor();
  await shot(p).waitFor();
  await p.locator('main article.user img[alt="From my camera after restart"]').waitFor();
  console.log('PASS Pi branch restores both directions after hub restart and file deletion');
  c.reset();
  await c.type('/reload');
  await c.expect(/Rejoined Companion/);
  // Kill only our isolated fixture, identified by its private lock AND installation path.
  const pid = Number(
    execFileSync('fuser', [root + '/pi-companion/hub.sock.lock'], {
      encoding: 'utf8',
      stdio: 'pipe',
    }).trim(),
  );
  assert(Number.isSafeInteger(pid) && pid > 1);
  assert(
    readFileSync(`/proc/${pid}/cmdline`, 'utf8')
      .split('\0')
      .includes(packagePath + '/hub.mjs'),
  );
  c.reset();
  d.reset();
  process.kill(pid, 'SIGKILL');
  await d.expect(/Companion offline/);
  await sleep(1200);
  await assert.rejects(p.request.get(url));
  await c.type('/remote connect 127.0.0.1');
  await c.expect(/PIN: [0-9]{10}/);
  await d.expect(/Rejoined Companion/);
  console.log('PASS same-session reload and crash recovery without spawning a listener');
  await c.type('/remote disconnect');
  d.reset();
  await d.type('/remote shutdown');
  await sleep(800);
  await d.type('/remote connect 127.0.0.1');
  await d.expect(/PIN: [0-9]{10}/);
  await sleep(2200);
  await d.type('/remote status');
  await d.expect(/connected · 1 session ·/);
  console.log(
    'PASS explicit restart restores enrolled sessions and history, not switched or disconnected terminals',
  );
  await c.type('desktop still here');
  await c.expect(/Received: desktop still here/);
  assert.deepEqual(pagePrompts.at(-1), { text: 'desktop still here', ...disconnected });
  await d.type('/remote disconnect');
  await sleep(800);
  await assert.rejects(p.request.get(url));
  assert.deepEqual(errors, []);
  piPackage(root + '/0', 'remove');
  assert(!execFileSync('pi', ['list'], { env, encoding: 'utf8' }).includes(packagePath));
  console.log('PASS package removal');
  console.log('PASS first departure, stale routes, session switch, tab reload, final shutdown');
} finally {
  for (const c of children) if (!c.stdin.destroyed) c.stdin.write('\x03');
  await sleep(150);
  for (const c of children) if (!c.stdin.destroyed) c.stdin.write('\x03');
  await browser?.close();
  model.close();
  await sleep(700);
  for (const c of children) c.kill();
  rmSync(root, { recursive: true, force: true });
}
