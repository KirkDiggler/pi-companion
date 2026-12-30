import test from 'node:test';
import assert from 'node:assert/strict';
import { activity } from './activity.mjs';
const legacy = (a) => { const { active, latest, recent } = a.view(); return { active, latest, recent }; };

test('tracks concurrent calls without publishing arguments, names, IDs or result text', () => {
  const a = activity();
  a.start('secret-id', 'bash');
  a.start('other-id', 'update_page');
  assert.deepEqual(legacy(a), { active: ['Tool 1', 'Page update 2'], latest: null, recent: [] });
  a.end('secret-id', true);
  assert.deepEqual(legacy(a), { active: ['Page update 2'], latest: 'Tool failed', recent: ['Tool failed'] });
  a.end('other-id', false);
  assert.deepEqual(legacy(a), { active: [], latest: 'Page update outcome unknown', recent: ['Page update outcome unknown', 'Tool failed'] });
});

test('simultaneous generic calls have distinct stable public numbers', () => {
  const a = activity();
  a.start('secret-one', 'bash');
  a.start('secret-two', 'read');
  assert.deepEqual(a.view().active, ['Tool 1', 'Tool 2']);
  a.end('secret-one', false);
  assert.deepEqual(a.view().active, ['Tool 2']);
});

test('only an explicit artifact acknowledgement establishes landed, unchanged or failed', () => {
  const a = activity();
  for (const [name, ack, expected] of [
    ['update_page', true, 'Page updated'],
    ['update_page', false, 'Page unchanged'],
    ['update_shape_map', true, 'Map updated'],
    ['update_shape_map', false, 'Map unchanged'],
    ['update_page', 'failed', 'Page update failed'],
  ]) {
    a.start('id', name);
    a.ack('id', ack);
    a.end('id', ack === 'failed');
    assert.equal(a.view().latest, expected);
  }
  a.start('id', 'update_page');
  a.end('id', true);
  assert.equal(a.view().latest, 'Page update outcome unknown');
});

test('interruptions preserve unknown across generic results, until an artifact result or reset', () => {
  const a = activity();
  a.start('a', 'update_shape_map');
  a.start('b', 'read_page');
  a.interrupt();
  assert.deepEqual(legacy(a), { active: [], latest: 'Map update outcome unknown', recent: ['Tool outcome unknown', 'Map update outcome unknown'] });
  a.start('c', 'bash');
  a.end('c', false);
  assert.equal(a.view().latest, 'Map update outcome unknown');
  a.start('d', 'bash');
  a.end('d', true);
  assert.equal(a.view().latest, 'Map update outcome unknown');
  a.start('e', 'update_page');
  a.ack('e', true);
  a.end('e', false);
  assert.equal(a.view().latest, 'Page updated');
  a.start('f', 'bash');
  a.end('f', true);
  assert.equal(a.view().latest, 'Tool failed');
  a.reset();
  assert.deepEqual(legacy(a), { active: [], latest: null, recent: [] });
  a.start('g', 'bash');
  assert.deepEqual(a.view().active, ['Tool 1']);
});

test('a generic failure cannot erase a Page unknown, and reset clears it', () => {
  const a = activity();
  a.start('page', 'update_page');
  a.end('page', true);
  a.start('tool', 'bash');
  a.end('tool', true);
  assert.equal(a.view().latest, 'Page update outcome unknown');
  a.reset();
  a.start('tool', 'bash');
  a.end('tool', true);
  assert.equal(a.view().latest, 'Tool failed');
});

test('stale and malformed acknowledgements cannot assert success', () => {
  const a = activity();
  a.ack('a', true);
  a.start('a', 'update_page');
  a.ack('a', { changed: true });
  a.end('a', false);
  assert.equal(a.view().latest, 'Page update outcome unknown');
  a.start('b', 'bash');
  a.ack('b', true);
  a.end('b', false);
  assert.equal(a.view().latest, 'Page update outcome unknown');
});

test('recent activity is bounded, safe, newest first and reset with the session', () => {
  const a = activity();
  a.start('private-id', 'secret-tool-name');
  a.end('private-id', false);
  a.start('page', 'update_page');
  a.end('page', false);
  assert.deepEqual(a.view().recent, ['Page update outcome unknown', 'Tool finished']);
  for (let i = 0; i < 25; i++) {
    a.start(`private-${i}`, 'secret-tool-name');
    a.end(`private-${i}`, true);
  }
  assert.equal(a.view().recent.length, 20);
  assert(a.view().recent.every((label) => label === 'Tool failed'));
  a.reset();
  assert.deepEqual(a.view().recent, []);
});

test('interrupted calls are recorded as unknown unless explicitly acknowledged', () => {
  const a = activity();
  a.start('a', 'update_page');
  a.start('b', 'read');
  a.start('c', 'update_shape_map');
  a.ack('c', false);
  a.interrupt();
  assert.deepEqual(a.view().recent, ['Map unchanged', 'Tool outcome unknown', 'Page update outcome unknown']);
});


test('approved headings group actions and delayed endings keep their original group across turns', () => {
  const a = activity();
  a.start('h', 'public_activity_heading'); a.start('r', 'read'); a.heading('h', 'Reviewing documentation');
  a.batch(); a.start('p', 'update_page'); a.ack('p', true); a.end('p', false); a.end('r', true);
  assert.deepEqual(a.view().groups, [
    { heading: 'Activity', items: [{ label: 'Page update', status: 'finished', receipt: 'updated' }] },
    { heading: 'Reviewing documentation', items: [{ label: 'Reading a file', status: 'failed' }] },
  ]);
  a.batch(); a.start('next', 'bash');
  assert.equal(a.view().active[0], 'Tool 3');
  assert.equal(a.view().latest, 'Tool failed');
  assert(a.view().recent.includes('Page updated'));
});

test('only resolver approved safe labels for read edit write are published', () => {
  const a = activity({ resolveTarget: (cwd, path) => path === '/allowed' && cwd === '/work' ? 'README.md' : 'bad/private' });
  a.start('a', 'read', { path: '/allowed', data: 'secret' }, '/work');
  a.start('b', 'edit', { path: '/private' }, '/work');
  a.start('c', 'bash', { path: '/allowed', command: 'secret' }, '/work');
  assert.deepEqual(a.view().groups[0].items.map(x => [x.label,x.target]), [['Reading a file','README.md'], ['Editing a file',undefined], ['Running a command',undefined]]);
  assert.doesNotMatch(JSON.stringify(a.view()), /secret|private|allowed|work/);
});

test('unknown and interrupted rows, rejected headings and bounds', () => {
  const a = activity(); a.start('h','public_activity_heading'); a.heading('h','/private'); a.start('p','update_page'); a.start('x','read'); a.interrupt();
  assert.deepEqual(a.view().groups[0], { heading:'Activity', items:[{label:'Page update',status:'not completed',receipt:'unknown'},{label:'Reading a file',status:'not completed'}] });
  for (let i=0;i<30;i++) { a.batch(); a.start(String(i),'secret-tool'); a.end(String(i), false); }
  assert.equal(a.view().groups.length, 8); assert.doesNotMatch(JSON.stringify(a.view()), /private|secret/);
});

test('a new tool-free turn clears only current focus, not receipts or call numbering', () => {
  const a = activity(); a.turn(); a.start('h', 'public_activity_heading'); a.heading('h', 'Running tests');
  a.start('p','update_page'); a.end('p', false);
  assert.equal(a.view().focus, true);
  a.interrupt(); a.turn();
  assert.equal(a.view().focus, false);
  assert.equal(a.view().groups[0].heading, 'Running tests');
  assert.equal(a.view().latest, 'Page update outcome unknown');
  a.start('n','read'); assert.equal(a.view().active[0], 'Tool 2');
});

test('heading declarations are scoped, bounded, safe, and delayed finishes update their original group', () => {
  const a = activity();
  a.start('old', 'read'); a.start('heading', 'public_activity_heading'); a.start('new', 'bash');
  a.heading('heading', 'Running tests'); a.end('heading', false); a.end('new', true); a.end('old', false);
  assert.deepEqual(a.view().groups, [
    { heading: 'Running tests', items: [{ label: 'Running a command', status: 'failed' }] },
    { heading: 'Activity', items: [{ label: 'Reading a file', status: 'finished' }] },
  ]);
  a.batch(); a.start('ignored','public_activity_heading'); a.heading('ignored','/private'); a.end('ignored');
  a.heading('ignored','Running tests'); a.start('x','read');
  assert.equal(a.view().groups[0].heading,'Activity');
  for (let i = 0; i < 50; i++) { a.batch(); a.start(`h${i}`, 'public_activity_heading'); a.end(`h${i}`); }
  assert.equal(a.view().groups[0].items[0].label, 'Reading a file', 'empty headings do not evict real work');
  for (let i = 0; i < 30; i++) { a.batch(); a.start(`x${i}`, 'secret-tool'); a.end(`x${i}`, false); }
  assert.equal(a.view().groups.length, 8);
  assert.doesNotMatch(JSON.stringify(a.view()), /secret|private/);
});

test('action rows and exported active identifiers remain bounded during a large batch', () => {
  const a = activity();
  for (let i = 0; i < 100; i++) a.start(`id${i}`, 'read');
  assert.equal(a.view().groups[0].items.length, 20);
  assert.equal(a.view().active.length, 20);
  a.interrupt();
  assert(a.view().groups[0].items.every(item => item.status === 'not completed'));
});

test('section update receipts are Page activity without section arguments', () => {
  const a = activity();
  for (const [ack, expected] of [[true, 'Page updated'], [false, 'Page unchanged'], ['failed', 'Page update failed']]) {
    a.start('id', 'update_section', { name: 'private heading', markdown: 'private body' });
    a.ack('id', ack);
    a.end('id', ack === 'failed');
    assert.equal(a.view().latest, expected);
    assert.equal(a.view().groups[0].items.at(-1).label, 'Page update');
    assert.doesNotMatch(JSON.stringify(a.view()), /private/);
  }
});
