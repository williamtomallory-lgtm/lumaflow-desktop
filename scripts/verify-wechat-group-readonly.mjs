import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const root=path.resolve(import.meta.dirname,'..'),require=createRequire(import.meta.url);
process.env.NODE_PATH=path.join(root,'app/resources/app/node_modules');require('node:module').Module._initPaths();
const {WindowsDriver}=require('../app/resources/native/win32-local/windows-driver.cjs');
const {VisualState}=require('../app/resources/native/win32-local/visual-state.cjs');
const {RuntimeEngine,headerVisualFingerprint}=require('../app/resources/native/win32-local/runtime-engine.cjs');
const {localMotionSceneKey}=require('../client/native-wechat/observation-guard.cjs');
const captureDriver=new WindowsDriver('wechat'),visual=new VisualState('wechat');
const report={status:'FAIL',actualWechat:true,syntheticDecisions:true,cloudRequests:0,messagesSent:0,desktopInputActions:0,historyWrites:0,checks:[]};
try{
 const first=await captureDriver.capture(),layout=visual.layout(first.image),scene=localMotionSceneKey(first,layout,1);
 assert(scene,'No reliable local window scene');assert(visual.hasComposer(first.image),'Current window is not a readable chat');
 report.completeContactIdentityAvailable=Boolean(headerVisualFingerprint(first.image,layout,'wechat'));
 let calls=0;
 const runtime=new RuntimeEngine({driver:{platform:'wechat',capture:async()=>{
  const frame=await captureDriver.capture();assert.equal(localMotionSceneKey(frame,visual.layout(frame.image),1),scene,'Conversation window changed; stopping read-only check');return frame;
 }},visual,agent:{decide:async()=>{calls++;return{kind:'no_reply',conversation:'只读检查',incomingSummary:'仅用于内存中的重复识别验证',contents:[],requestID:'readonly-'+calls};}},timelineStore:{load:()=>[],save(){}},emitState(){}});
 runtime.state.isRunning=true;runtime.runRevision=1;runtime.baseline=first;
 // Restrict this diagnostic to the currently visible chat. The driver exposes
 // capture only: no clicks, keys, clipboard, switching or sending are available.
 runtime.resolvedUnreadState=async()=>({hasGlobalIndicator:false,visibleTargets:[]});
 runtime.selectOneUnread=async()=>null;
 await runtime.processConversation(first,1,{identityReferenceImage:first.image});
 for(let round=0;round<6;round++){await runtime.runRound(1);await new Promise(resolve=>setTimeout(resolve,220));}
 report.readingRounds=6;report.syntheticModelCalls=calls;report.inMemoryRecords=runtime.state.timeline.length;
 assert.equal(calls,1,'The current scene changed or repeat recognition still occurred; inspect before claiming a stable-scene pass');
 assert.equal(runtime.state.timeline.length,1);
 report.checks.push('Actual current WeChat window maintained a stable local scene across six read-only rounds');
 report.checks.push('One in-memory no-reply observation stayed one record, with no cloud requests, desktop input or history writes');
 report.status='PASS';
}catch(error){report.error=error.message;process.exitCode=1;}
finally{captureDriver.cancelPending();await fs.writeFile(path.join(root,'verification/wechat-group-readonly-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));}
