import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { createStore } from './store.mjs';
import { createInboxService } from './inbox-service.mjs';
import { deleteHistoryMessage } from './message-history.mjs';
const require=createRequire(import.meta.url);
const {deleteHistoryMessage:deleteNative}=require('../client/native-wechat/runtime-history.cjs');
const root=path.resolve(import.meta.dirname,'..');
process.env.NODE_PATH=path.join(root,'app/resources/app/node_modules'); require('node:module').Module._initPaths();
const nativeRuntimePath = path.join(root, 'app/resources/native/win32-local/runtime-engine.cjs');
const hasNativeRuntime = existsSync(nativeRuntimePath);
const nativeTest = hasNativeRuntime ? test : (label, run) => test(label, { skip: 'Requires the locally built desktop runtime' }, run);
const { RuntimeEngine } = hasNativeRuntime ? require(nativeRuntimePath) : {};
const { TimelineStore } = hasNativeRuntime ? require('../app/resources/native/win32-local/timeline-store.cjs') : {};
const { parseAgentDecision } = hasNativeRuntime ? require('../app/resources/native/win32-local/decision.cjs') : {};

async function temporary(run){const dir=await fs.mkdtemp(path.join(os.tmpdir(),'lumaflow-history-test-'));try{await run(dir);}finally{assert.equal(path.dirname(path.resolve(dir)),path.resolve(os.tmpdir()));assert(path.basename(dir).startsWith('lumaflow-history-test-'));await fs.rm(dir,{recursive:true,force:true});}}
const record=(id,decision='no_reply')=>({id,model_request_id:id,platform:'wechat',conversation_title:'合成群',incoming_summary:'今天正常施工',draft_text:decision==='reply'?'收到':'',decision,occurred_at:Date.parse('2026-11-07T02:00:00Z')/1000,message_context:{conversation_type:'group',sender_names:['合成员']}});

test('daily history includes no-reply observations and only receipt-confirmed outgoing messages',()=>temporary(async dir=>{
  const store=createStore(dir);store.state.requests=[record('a'),record('b','reply'),record('c','reply')];store.state.executions=[{request_id:'c',result:'sent'}];store.save();
  const data=JSON.parse(await fs.readFile(path.join(dir,'message-history/2026-11-06.json'),'utf8'));
  assert.equal(data.timeZone,'America/Toronto');assert.equal(data.messages.filter(x=>x.direction==='incoming').length,3);assert.deepEqual(data.messages.filter(x=>x.direction==='outgoing').map(x=>x.requestId),['c']);
}));
test('reply saves persist canonical state before publishing the combined daily export',()=>temporary(async dir=>{
  const store=createStore(dir);
  const dayFile=path.join(dir,'message-history/2026-11-06.json');
  store.state.requests.push(record('a','reply'));
  store.save({deferMessageHistory:true});
  store.state.executions.push({request_id:'a',result:'sent'});
  store.save({deferMessageHistory:true});
  const canonical=JSON.parse(readFileSync(store.statePath,'utf8'));
  assert.equal(canonical.requests[0].model_request_id,'a');
  assert.equal(canonical.executions[0].result,'sent');
  assert.equal(existsSync(dayFile),false);
  assert.deepEqual(store.messageHistoryStatus().days,[{day:'2026-11-06',messageCount:2}]);
  const exported=JSON.parse(readFileSync(dayFile,'utf8'));
  assert.deepEqual(exported.messages.map(x=>x.direction),['incoming','outgoing']);
}));
test('single-message deletion survives restart, invalidates context, rewrites daily files and resists replay',()=>temporary(async dir=>{
  let store=createStore(dir);store.state.requests=[record('a','reply')];store.state.executions=[{request_id:'a',result:'sent'}];store.state.memories=[{platform:'wechat',conversation_title:'合成群',summary:'包含旧来信'}];store.save();
  deleteHistoryMessage(store,{requestId:'a',part:'incoming'});assert.equal(store.state.requests[0].incoming_summary,'');assert.equal(store.state.memories[0].invalidated_by_deletion,true);
  let data=JSON.parse(await fs.readFile(path.join(dir,'message-history/2026-11-06.json'),'utf8'));assert.deepEqual(data.messages.map(x=>x.direction),['outgoing']);
  store=createStore(dir);store.state.requests.push(record('a','reply'));store.save();
  assert.equal(createInboxService({store}).conversations()[0].records[0].incoming,'');
  deleteHistoryMessage(store,{requestId:'a',part:'reply'});
  data=JSON.parse(await fs.readFile(path.join(dir,'message-history/2026-11-06.json'),'utf8'));assert.equal(data.messages.length,0);assert.equal(createInboxService({store}).conversations().length,0);
  assert.equal(store.state.executions[0].result,'sent');
}));
test('failed canonical deletion write rolls back message content and tombstones',()=>{
  const state={requests:[record('a')],memories:[]};const store={state,save(){throw Error('disk');}};
  assert.throws(()=>deleteHistoryMessage(store,{requestId:'a',part:'incoming'}),/disk/);assert.equal(state.requests[0].incoming_summary,'今天正常施工');assert.equal(state.deletedMessageParts,undefined);
});
nativeTest('native delete removes only the chosen direction and cancels a pending unsent draft',()=>temporary(async dir=>{
  const timeline=new TimelineStore('wechat',dir);const runtime={state:{timeline:[{id:'one',incomingMessage:'来信',contents:[{kind:'text',text:'草稿'}],status:'awaitingConfirmation',createdAt:new Date().toISOString()}]},pending:{timelineID:'one'},discardReply(){this.pending=null;this.state.timeline[0].status='discarded';},updateTimeline(id,patch){this.state.timeline=this.state.timeline.map(x=>x.id===id?{...x,...patch}:x);timeline.save(this.state.timeline);}};
  deleteNative(runtime,'one','incoming');assert.equal(runtime.pending,null);assert.equal(timeline.load()[0].hiddenIncoming,true);assert.equal(timeline.load()[0].contents[0].text,'草稿');
  deleteNative(runtime,'one','reply');assert.equal(timeline.load()[0].hiddenReply,true);assert.equal(timeline.load()[0].contents.length,0);
  runtime.state.timeline[0].status='sending';assert.throws(()=>deleteNative(runtime,'one','incoming'),/正在处理/);
}));
nativeTest('an active group cannot starve a separately verified unread chat',async()=>{
  const frame={png:Buffer.from('fixture'),image:{width:10,height:10,data:Buffer.alloc(400)}};let routed=false;
  const runtime={driver:{platform:'wechat',capture:async()=>frame},baseline:frame,state:{isRunning:true},ensureActive(){},publish(){},reportUnreadDebug(){},
    visual:{layout:()=>({latestMessages:{x:.3,y:.1,width:.7,height:.8}}),difference:()=>1},resolvedUnreadState:async()=>({hasGlobalIndicator:true,visibleTargets:[{normalizedY:.1}]}),
    selectOneUnread:async()=>frame,routeUnreadCandidate:async(_frame,_revision,_unread,preferred)=>{assert.equal(preferred,frame);routed=true;return 'completed';}};
  assert.equal(await RuntimeEngine.prototype.runRound.call(runtime,1),'completed');assert.equal(routed,true);
});
nativeTest('observed no-reply messages retain the server identifier and long source text',()=>{
  const source='原文'.repeat(500);const result=parseAgentDecision(JSON.stringify({decision:'no_reply',conversation:'合成群',incoming_summary:source,request_id:'source_one'}));
  assert.equal(result.requestID,'source_one');assert.equal(result.incomingSummary,source);
});
