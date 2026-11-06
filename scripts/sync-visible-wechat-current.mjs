import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {ingestVisibleMessages} from '../server/visible-messages.mjs';
const root=path.resolve(import.meta.dirname,'..'),require=createRequire(import.meta.url);
process.env.NODE_PATH=path.join(root,'app/resources/app/node_modules');require('node:module').Module._initPaths();
const {WindowsDriver}=require('../app/resources/native/win32-local/windows-driver.cjs');
const {VisualState}=require('../app/resources/native/win32-local/visual-state.cjs');
const {headerVisualFingerprint}=require('../app/resources/native/win32-local/conversation-fingerprint.cjs');
const {prepareVisionJPEG}=require('../app/resources/native/win32-local/vision-image.cjs');
const {observationKey}=require('../client/native-wechat/observation-guard.cjs');
const driver=new WindowsDriver('wechat'),visual=new VisualState('wechat');
const report={status:'FAIL',actualWechat:true,desktopInputActions:0,messagesSent:0,modelRequests:1,scope:'current-visible-window-no-scrolling'};
try{
 const frame=await driver.capture(),layout=visual.layout(frame.image),snapshotId=observationKey(frame,layout,0);
 assert(visual.hasComposer(frame.image)&&snapshotId,'The current WeChat chat cannot be reliably read');
 await fs.writeFile(path.join(root,'verification/wechat-visible-sync-window.png'),frame.png);
 const image=prepareVisionJPEG(frame.png),external=headerVisualFingerprint(frame.image,layout,'wechat');
 const token=(await fs.readFile(path.join(root,'data/local-token.txt'),'utf8')).trim();
 const response=await fetch('http://127.0.0.1:18745/client/yijian/reply/responses?platform=wechat'+(external?'&conversation_external_id='+encodeURIComponent(external):''),{
  method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},signal:AbortSignal.timeout(70000),
  body:JSON.stringify({model:'server-managed',local_context:{observation_only:true,sync_visible_messages:true,visible_snapshot_id:snapshotId},messages:[{role:'user',content:[{type:'text',text:'只识别并同步当前截图可见消息，不生成回复，不执行桌面操作。'},{type:'image_url',image_url:{url:'data:'+image.mimeType+';base64,'+image.data.toString('base64')}}]}]})
 });
 const result=await response.json();if(!response.ok)throw Error(String(result.msg||'Visible recognition failed').slice(0,400));
 const observation=result.local_observation,sync=result.local_visible_sync;
 assert(observation?.visible_messages?.length&&sync?.ids?.length,'The visual model did not provide a usable visible-message transcript');
 const localState=JSON.parse(await fs.readFile(path.join(root,'data/local-state.json'),'utf8'));
 const sourceRecord={id:'readonly-replay',platform:'wechat',conversation_title:observation.conversation,conversation_external_id:external||'',account_label:(localState.rules.find(row=>row.platform==='wechat')?.self_names||[]).join('、').slice(0,300),message_context:observation.message_context};
 const replay=ingestVisibleMessages({state:structuredClone(localState),save(){}},{sourceRecord,messages:observation.visible_messages,snapshotId});
 assert.equal(replay.inserted,0,'Replaying the same visible snapshot would create duplicate history');
 await fs.writeFile(path.join(root,'.local-data/visible-sync-current-transcript.json'),JSON.stringify({observation,sync},null,2));
 Object.assign(report,{status:'PASS',synced:sync.inserted,reused:sync.reused,messageCount:observation.visible_messages.length,incoming:observation.visible_messages.filter(message=>message.direction==='incoming').length,outgoing:observation.visible_messages.filter(message=>message.direction==='outgoing').length,replayNewRecords:replay.inserted,conversationId:sync.conversationId,items:observation.visible_messages.map(message=>({direction:message.direction,kind:message.kind,chars:message.text.length,displayTime:message.display_time,partial:message.partial}))});
}catch(error){report.error=error.message;process.exitCode=1;}
finally{driver.cancelPending();await fs.writeFile(path.join(root,'verification/visible-wechat-sync-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));}
