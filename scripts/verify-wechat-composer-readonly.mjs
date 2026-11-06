import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const root=path.resolve(import.meta.dirname,'..'),require=createRequire(import.meta.url);
process.env.NODE_PATH=path.join(root,'app/resources/app/node_modules');require('node:module').Module._initPaths();
const {WindowsDriver}=require('../app/resources/native/win32-local/windows-driver.cjs');
const {VisualState}=require('../app/resources/native/win32-local/visual-state.cjs');
const {RuntimeEngine}=require('../app/resources/native/win32-local/runtime-engine.cjs');
const {headerVisualFingerprint}=require('../app/resources/native/win32-local/conversation-fingerprint.cjs');
const {PNG}=require('pngjs');
const driver=new WindowsDriver('wechat'),visual=new VisualState('wechat'),probe='LumaFlow 输入校验，不发送';
const report={actualWechat:true,messagesSent:0,probeOnly:true,checks:[]};let pasted=false,editor;
try{
  const frame=await driver.capture(),layout=visual.layout(frame.image);
  const reference=PNG.sync.read(await fs.readFile(path.join(root,'verification/reception-repair-paste-before.png')));
  reference.dpiScale=frame.image.dpiScale;
  assert.equal(headerVisualFingerprint(frame.image,layout,'wechat'),headerVisualFingerprint(reference,visual.layout(reference),'wechat'),'The verified private conversation changed; no input attempted');
  assert(visual.hasComposer(frame.image),'Editor is not verified');
  const c=layout.composer;editor={x:c.x+c.width*.03,y:c.y+c.height*.03,width:c.width*.94,height:c.height*.65};
  assert.equal((await driver.recognizeChatTitle(frame,editor)).replace(/\s+/gu,''),'','Input contains an unsaved draft; left untouched');
  report.composerTop=c.y;report.composerPixels=Math.round(c.y*frame.image.height);
  const runtime=new RuntimeEngine({driver,visual,agent:{},timelineStore:{load:()=>[],save(){}},emitState(){}});
  runtime.state.isRunning=true;runtime.runRevision=1;pasted=true;
  const filled=await runtime.fillAndVerify({source:{kind:'text',text:probe}},1);assert(filled,'The probe did not appear in the input box');
  await fs.writeFile(path.join(root,'verification/wechat-composer-probe.png'),filled.filled.png);
  const text=await driver.recognizeChatTitle(filled.filled,editor);assert(/LumaFlow/iu.test(text),'Input OCR did not confirm the probe');
  report.checks.push('The verified actual WeChat input box received the complete clipboard probe');
  await runtime.clearFocusedComposer({normalizedX:c.x+c.width*.5,normalizedY:c.y+c.height*.45},1);pasted=false;
  const cleared=await driver.capture();assert.equal((await driver.recognizeChatTitle(cleared,editor)).replace(/\s+/gu,''),'');
  report.checks.push('The probe was removed without pressing a send shortcut');report.status='PASS';
}catch(error){report.status='FAIL';report.error=error.message;process.exitCode=1;}
finally{
  if(pasted&&editor){try{const frame=await driver.capture();const text=await driver.recognizeChatTitle(frame,editor);if(/LumaFlow/iu.test(text)){await driver.click(editor.x+editor.width*.5,editor.y+editor.height*.5);await driver.key('clear');report.probeCleared=true;}}catch{}}
  driver.cancelPending();await fs.writeFile(path.join(root,'verification/wechat-composer-readonly-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}
