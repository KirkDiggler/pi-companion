import test from 'node:test';
import assert from 'node:assert/strict';
import { pageAccess } from './page-access.mjs';

test('the roster lists only other connected sessions without reading Pages', async () => {
  const sessions = new Map([['source', {session:'s',name:'Source'}], ['reader',{session:'r',name:'Reader'}], ['offline',{session:'x',name:'Offline',socket:{destroyed:true}}]]);
  let reads = 0;
  const access = pageAccess(sessions, async () => { reads++; throw Error('unexpected read'); });
  assert.deepEqual(await access.tool('reader','list_sessions',{}), {sessions:[{source:'source',name:'Source',pitch:''}]});
  assert.equal(reads,0);
  sessions.delete('source');
  assert.deepEqual(await access.tool('reader','list_sessions',{}), {sessions:[]});
  await assert.rejects(access.tool('reader','get_section',{source:'source',index:0}),/access/i);
  await assert.rejects(access.tool('reader','get_section',{source:'reader',index:0}),/access/i);
});

test('foreign reads are current-only and return no edit base', async () => {
  const sessions = new Map([['source',{session:'s',name:'Source'}],['reader',{session:'r',name:'Reader'}]]);
  let revision='a', reads=0;
  const access=pageAccess(sessions, async () => { reads++; return {current:revision,text:'# First\nhello\n## Child\nnested\n# First\nsecond\n'}; }, async () => revision);
  assert.deepEqual(await access.tool('reader','list_sections',{source:'source'}), {source:'source',revision:'a',sections:[{index:0,name:'First',level:1},{index:1,name:'Child',level:2},{index:2,name:'First',level:1}]});
  assert.equal(reads,1);
  assert.deepEqual(await access.tool('reader','get_section',{source:'source',index:0,revision:'a'}), {source:'source',revision:'a',index:0,name:'First',level:1,markdown:'hello\n## Child\nnested\n'});
  assert.equal(reads,2, 'one Page content read per get');
  await assert.rejects(access.tool('reader','get_section',{source:'source',name:'First'}),/ambiguous/i);
  await assert.rejects(access.tool('reader','get_section',{source:'source',index:0,name:'First'}),/selector/i);
  revision='b';
  await assert.rejects(access.tool('reader','get_section',{source:'source',index:0,revision:'a'}),/stale/i);
  for (const op of ['read_page','update_page','update_section','read_shape_map','update_shape_map','share_image','reply_to_map_question','link_map_exchange'])
    await assert.rejects(access.tool('reader',op,{source:'source'}),e=>e.message==='Page access denied.');
});

test('disconnect or replacement during an async Page read suppresses the result', async () => {
  for (const stop of ['source','reader','replace']) {
    const sessions=new Map([['s',{session:'s',name:'S'}],['r',{session:'r',name:'R'}]]);
    let release, reached; const gate=new Promise(r=>release=r), started=new Promise(r=>reached=r);
    const access=pageAccess(sessions,async()=>{reached(); await gate; return {current:'r',text:'# X\nsecret'};},async()=> 'r');
    const job=access.tool('r','get_section',{source:'s',index:0});
    await started;
    if (stop==='replace') sessions.set('s',{session:'s2',name:'Other'}); else sessions.delete(stop==='source'?'s':'r');
    release(); await assert.rejects(job,/access/i);
  }
});

test('a concurrent edit is detected without rereading Page contents; errors hide paths', async () => {
  const sessions=new Map([['s',{session:'s',name:'S'}],['r',{session:'r',name:'R'}]]);
  let reads=0;
  const access=pageAccess(sessions,async()=>{reads++; return {current:'one',text:'# X\nsecret'};},async()=> 'two');
  await assert.rejects(access.tool('r','get_section',{source:'s',index:0}),/stale/i);
  assert.equal(reads,1);
  const broken=pageAccess(sessions,async()=>{throw Error('/private/store/file.git');},async()=> 'one');
  await assert.rejects(broken.tool('r','get_section',{source:'s',index:0}),e=>e.message==='Page unavailable.');
});

test('disconnect during the lightweight tip check suppresses the result', async () => {
  const sessions=new Map([['s',{session:'s',name:'S'}],['r',{session:'r',name:'R'}]]);
  let release, reached; const gate=new Promise(r=>release=r), started=new Promise(r=>reached=r);
  const access=pageAccess(sessions,async()=>({current:'a',text:'# A\nsecret'}),async()=>{reached(); await gate; return 'a';});
  const job=access.tool('r','get_section',{source:'s',index:0});
  await started; sessions.delete('s'); release();
  await assert.rejects(job,/access/i);
});

test('session pitch is own-connection-only, transient, validated and never reads Pages', async () => {
  const source={session:'s',name:'Source'}, reader={session:'r',name:'Reader'};
  const sessions=new Map([['s',source],['r',reader]]);
  let reads=0;
  const access=pageAccess(sessions,async()=>{reads++; throw Error('unexpected Page read');});
  const roster=async()=>(await access.tool('r','list_sessions',{})).sessions[0];
  assert.equal((await roster()).pitch,'');
  assert.deepEqual(await access.tool('s','set_session_pitch',{pitch:'Investigating tests'}),{pitch:'Investigating tests'});
  assert.equal((await roster()).pitch,'Investigating tests');
  assert.deepEqual(await access.tool('s','set_session_pitch',{pitch:'  Designing  APIs  '}),{pitch:'Designing  APIs'});
  assert.equal((await roster()).pitch,'Designing  APIs');
  assert.deepEqual(await access.tool('s','set_session_pitch',{pitch:'   '}),{pitch:''});
  assert.equal((await roster()).pitch,'');
  await assert.rejects(access.tool('s','set_session_pitch',{pitch:'  '+ 'x'.repeat(179)}),/pitch|invalid/i);
  await assert.rejects(access.tool('s','set_session_pitch',{pitch:'  x\n'}),/pitch|invalid/i);
  await access.tool('s','set_session_pitch',{pitch:'Designing APIs'});
  assert.equal((await roster()).pitch,'Designing APIs');
  for (const args of [{pitch:'x',source:'r'},{pitch:'x',target:'r'},{pitch:'x',session:'r'},{},{pitch:null},{pitch:'a'.repeat(181)},{pitch:'line\nbreak'},{pitch:'\u0085'},{pitch:'\u2028'}])
    await assert.rejects(access.tool('s','set_session_pitch',args),/pitch|invalid/i);
  assert.equal((await roster()).pitch,'Designing APIs');
  assert.equal(reader.pitch,undefined);
  await access.tool('s','set_session_pitch',{pitch:'🟢'.repeat(180)});
  assert.equal((await roster()).pitch,'🟢'.repeat(180));
  await access.tool('s','set_session_pitch',{pitch:''});
  assert.equal((await roster()).pitch,'');
  assert.equal(reads,0);
  sessions.delete('s');
  await assert.rejects(access.tool('s','set_session_pitch',{pitch:'offline'}),/access/i);
  sessions.set('s',{session:'s',name:'Source'});
  assert.equal((await roster()).pitch,'');
});
