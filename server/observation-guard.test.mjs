import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import path from 'node:path';
import { existsSync } from 'node:fs';
const require=createRequire(import.meta.url),root=path.resolve(import.meta.dirname,'..');
process.env.NODE_PATH=path.join(root,'app/resources/app/node_modules');require('node:module').Module._initPaths();
const {localMotionSceneKey,observationKey}=require('../client/native-wechat/observation-guard.cjs');
const nativeRuntimePath = path.join(root, 'app/resources/native/win32-local/runtime-engine.cjs');
const hasNativeRuntime = existsSync(nativeRuntimePath);
const nativeTest = hasNativeRuntime ? test : (label, run) => test(label, { skip: 'Requires the locally built desktop runtime' }, run);
const { RuntimeEngine } = hasNativeRuntime ? require(nativeRuntimePath) : {};
const layout={header:{x:.3,y:0,width:.7,height:.1},chat:{x:.3,y:.1,width:.7,height:.7},messages:{x:.3,y:.1,width:.7,height:.7},latestMessages:{x:.3,y:.1,width:.7,height:.7},composer:{x:.3,y:.8,width:.7,height:.2}};
function frame(mark=0){
 const image={width:200,height:200,dpiScale:1,data:Buffer.alloc(200*200*4,255)};
 image.data[(80*200+90)*4]=mark;
 return {window:{handle:'synthetic-wechat',title:'相同的截断群标题... (8)'},image,png:Buffer.from('fixture-'+mark)};
}
test('window-local motion scope survives GIF changes but not a header, window, or visit change',()=>{
 const first=frame(1),animated=frame(2);assert.equal(localMotionSceneKey(first,layout),localMotionSceneKey(animated,layout));
 assert.notEqual(observationKey(first,layout),observationKey(animated,layout));
 const other=frame(1);other.image.data[(8*200+80)*4]=0;assert.notEqual(localMotionSceneKey(first,layout),localMotionSceneKey(other,layout));
 other.window.handle='another-window';assert.notEqual(localMotionSceneKey(first,layout),localMotionSceneKey(other,layout));
 assert.notEqual(localMotionSceneKey(first,layout,0),localMotionSceneKey(first,layout,1));
});
test('observation fingerprints exclude the sidebar and composer but include new bubble pixels',()=>{
 const first=frame(1),next=frame(1),key=observationKey(first,layout);
 next.image.data[(30*200+8)*4]=0;next.image.data[(190*200+90)*4]=0;
 assert.equal(observationKey(next,layout),key);
 next.image.data[(130*200+100)*4]=0;assert.notEqual(observationKey(next,layout),key);
});
test('missing frame evidence does not create a reusable observation identity',()=>{
 assert.equal(localMotionSceneKey({image:frame().image},layout),null);
 assert.equal(observationKey({window:{handle:'x'},image:{width:1,height:1,data:Buffer.alloc(3)}},layout),null);
});
function runtime(){
 let current=frame(1),calls=0;const events=[],diagnostics=[],options=[];
 const region={x:.4,y:.3,width:.2,height:.2};
 const visual={layout:()=>layout,hasComposer:()=>true,unreadState:()=>({hasGlobalIndicator:false,visibleTargets:[]}),motionAnalysis(){},mergedMotionProfileRegions:()=>[region],
  difference:(a,b,rect,masks)=>a.data.equals(b.data)?0:b.newText?.02:masks?.length?0:.01};
 const engine=new RuntimeEngine({driver:{platform:'wechat',capture:async()=>current},visual,
  agent:{decide:async(_png,_evidence,option)=>{calls++;options.push(option);return{kind:'no_reply',conversation:'群聊',incomingSummary:'同一段信息的第'+calls+'种模型表述',contents:[],requestID:'fixture-'+calls};}},
  timelineStore:{load:()=>[],save(){}},emitState:state=>events.push(state.phase),diagnostic:value=>diagnostics.push(value)});
 engine.ensureActive=()=>{};engine.rememberReliableWechatComposer=()=>{};engine.logScanDiagnostic=()=>{};
 engine.captureMotionAnalysis=async()=>({frame:current,analysis:{maskIsUsable:true,motionDifference:.01,persistentDifference:current.image.newText?.02:0,unresolvedDifference:0,motionRegions:[region],sampleCount:3}});
 return {engine,events,diagnostics,region,options,get calls(){return calls;},get current(){return current;},set current(value){current=value;}};
}
nativeTest('an unchanged no-reply viewport is not sent to the model or added to history twice',async()=>{
 const r=runtime(),context={previousPng:Buffer.from('before')};
 await r.engine.processConversation(r.current,1,context);
 for(let i=0;i<4;i++)await r.engine.processConversation(r.current,1,context);
 assert.equal(r.calls,1);assert.equal(r.engine.state.timeline.length,1);
 assert.ok(r.diagnostics.some(line=>line.includes('wechat_observation_unchanged')));
});
nativeTest('truncated group titles now learn motion; animated frames are filtered and new text inside the old mask still reaches the model',async()=>{
 const r=runtime();
 await r.engine.processConversation(r.current,1,{previousPng:Buffer.from('before'),triggerMotionAnalysis:{motionRegions:[r.region]}});
 assert.match(r.engine.motionConversationKey,/^wechat-window-motion:/);
 for(let mark=2;mark<7;mark++){r.current=frame(mark);assert.equal(await r.engine.runRound(1),'idle');}
 assert.equal(r.calls,1);assert.equal(r.engine.state.timeline.length,1);
 for(let mark=7;mark<9;mark++){
  r.current=frame(mark);r.current.image.newText=true;r.current.image.data[(125*200+105)*4]=mark;
  assert.equal(await r.engine.runRound(1),'completed');
 }
 assert.equal(r.calls,3);assert.equal(r.engine.state.timeline.length,3);
 assert.ok(r.events.includes('selecting'));
});
nativeTest('an already observed scene learns its first later animation without a second model request',async()=>{
 const r=runtime();await r.engine.processConversation(r.current,1,{previousPng:Buffer.from('before')});
 assert.equal(r.engine.motionConversationKey,null);
 r.current=frame(2);assert.equal(await r.engine.runRound(1),'idle');
 assert.equal(r.calls,1);assert.equal(r.engine.state.timeline.length,1);
 assert.match(r.engine.motionConversationKey,/^wechat-window-motion:/);
 assert.ok(r.diagnostics.some(line=>line.includes('wechat_observed_animation_only')));
});
nativeTest('a fresh navigation does not reuse an old same-prefix group observation',async()=>{
 const r=runtime();await r.engine.processConversation(r.current,1,{previousPng:Buffer.from('before')});
 await r.engine.processConversation(r.current,1,{identityReferenceImage:r.current.image});
 assert.equal(r.calls,2);assert.equal(r.engine.wechatMotionVisit,1);
});
nativeTest('visible-history sync is requested on entry and a changed chat header, without enlarging every same-chat request',async()=>{
 const r=runtime(),first=r.current;
 await r.engine.processConversation(first,1,{identityReferenceImage:first.image});
 assert.equal(r.options[0].syncVisibleMessages,true);assert.match(r.options[0].visibleSnapshotID,/^[a-f0-9]{64}$/);
 assert.ok(r.options[0].visionCrop.x>0 && r.options[0].visionCrop.x<layout.header.x);
 assert.equal(r.options[0].visionCrop.height,1);
 r.current=frame(2);await r.engine.processConversation(r.current,1,{previousPng:first.png,identityReferenceImage:first.image});
 assert.equal(r.options[1].syncVisibleMessages,false);
 const before=r.current;r.current=frame(3);r.current.image.data[(8*200+80)*4]=0;
 await r.engine.processConversation(r.current,1,{previousPng:before.png,identityReferenceImage:before.image});
 assert.equal(r.options[2].syncVisibleMessages,true);
});
nativeTest('the native client carries the visible snapshot contract over HTTP without changing assisted mode',async()=>{
 const {createServer}=await import('node:http'),{once}=await import('node:events'),{AgentClient}=require('../app/resources/native/win32-local/agent-client.cjs'),{PNG}=require('pngjs');let received;
 const server=createServer(async(req,res)=>{const chunks=[];for await(const chunk of req)chunks.push(chunk);received=JSON.parse(Buffer.concat(chunks));res.setHeader('content-type','application/json');res.end(JSON.stringify({output_text:JSON.stringify({decision:'no_reply',conversation:'合成群',incoming_summary:'',request_id:'synthetic-native-observation'})}));});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 try{const client=new AgentClient('unused-config','wechat');client.loadConfiguration=()=>({endpoint:'http://127.0.0.1:'+server.address().port+'/v1/responses',apiStyle:'responses',model:'synthetic',apiKey:''});client.loadIdentityEvidence=()=>'';
  const image=frame().image;await client.decide(PNG.sync.write(image),'',{operationMode:'assisted',syncVisibleMessages:true,visibleSnapshotID:'a'.repeat(64),expectedWechatTitle:'合成群'});
  assert.equal(received.local_context.sync_visible_messages,true);assert.equal(received.local_context.visible_snapshot_id,'a'.repeat(64));assert.equal(received.local_context.operation_mode,'assisted');
  assert.equal(received.local_context.expected_wechat_title,'合成群');
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
