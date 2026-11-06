import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
const root = path.resolve(import.meta.dirname,'..');
const require = createRequire(import.meta.url);
const bridge = path.resolve(process.argv[2] || path.join(root,'app/resources/native/win32-local'));
process.env.NODE_PATH = path.resolve(bridge,'../../app/node_modules');
require('node:module').Module._initPaths();
const {RuntimeEngine} = require(path.join(bridge,'runtime-engine.cjs'));
const {ProactiveTaskRunner,normalizeSnapshot} = require(path.join(bridge,'proactive-task-runner.cjs'));
const draft = '  第一句🙂\n---\n第二段\n结尾  ';
const trace = [];
const mock = {
  driver:{platform:'wechat',key:async key=>trace.push(key),paste:async text=>trace.push(['paste',text]),capture:async()=>({image:{}})},
  pending:{contents:[{source:{kind:'text',text:'旧草稿'}}]},state:{operationMode:'assisted'},
  publish(){},updateTimeline(){},ensureActive(){},diagnostic(){},clearFocusedComposer:async()=>true,
  visual:{hasComposer:()=>true,layout:()=>({composer:{x:0,y:0,width:1,height:1},composerInput:{}}),difference:()=>1}
};
RuntimeEngine.prototype.updateReply.call(mock,draft);
assert.equal(mock.pending.contents.length,1);
await RuntimeEngine.prototype.fillAndVerify.call(mock,mock.pending.contents[0],1);
assert.deepEqual(trace,[['paste',draft]]);
trace.length=0;
const navFrame={png:Buffer.from('synthetic'),image:{width:10,height:10,data:Buffer.alloc(400)}};
mock.visual.layout=()=>({conversationList:{x:0,y:0,width:.3,height:1},composer:{}});
mock.agent={navigationCandidates:async()=>({candidates:[]})};
mock.driver.openWechatTarget=async title=>trace.push(['search-verified',title]);
mock.driver.capture=async()=>navFrame;mock.driver.recognizeChatTitle=async()=>'演示好友';
assert.equal(await RuntimeEngine.prototype.selectOneUnread.call(mock,navFrame,1),null);
assert.deepEqual(trace,[]);
mock.wechatNavigationCache=null;
mock.agent.navigationCandidates=async()=>({candidates:[{title:'演示好友',chat_type:'private',unread:true}]});
assert.equal(await RuntimeEngine.prototype.selectOneUnread.call(mock,navFrame,1),navFrame);
assert.deepEqual(trace,[['search-verified','演示好友']]);
trace.length=0;
const runner = new ProactiveTaskRunner({platform:'wechat',driver:{
  activate:async()=>{},proactiveKey:async key=>trace.push(key),
  proactivePaste:async text=>trace.push(['paste',text]),proactiveClick:async(x,y)=>trace.push(['composer',x,y]),
  proactivePasteFile:async file=>trace.push(['file',file])
}});
runner.wait=async()=>{};runner.ensureActive=()=>{};
const snapshot = normalizeSnapshot({platform:'wechat',execution_id:'test',task_id:'test',targets:['演示好友'],start_target_index:0,start_content_index:0,contents:[{kind:'text',text:draft}]},'wechat');
await runner.openTarget('演示好友',1);
assert.deepEqual(trace,['search',['paste','演示好友'],'enter']);
trace.length=0;
await runner.sendItem(snapshot.contents[0],1);
assert.deepEqual(trace,[['composer',0.72,0.87],'clear',['paste',draft],'enter']);
trace.length=0;
await runner.sendItem({kind:'file',verified_local_file:'fixture.pdf'},1);
assert.deepEqual(trace,[['composer',0.72,0.87],'clear',['file','fixture.pdf'],'enter']);
const ps = require(path.join(bridge,'powershell-source.cjs'));
assert.match(ps,/Clipboard\]::SetText\(\$text\)[^}]*\}\s*Press-Key 0x56 \$true/);
assert.match(ps,/'paste-file' \{[\s\S]*?Clipboard\]::SetFileDropList\(\$files\)[^}]*\}\s*Press-Key 0x56 \$true/);
const temp=await fs.mkdtemp(path.join(os.tmpdir(),'lumaflow-visibility-'));
try {
  const fixture=await fs.readFile(new URL('../client/native-wechat/test-exposure.ps1',import.meta.url),'utf8');
  const testPath=path.join(temp,'guard.ps1');
  await fs.writeFile(testPath,'\uFEFF'+ps.slice(0,ps.lastIndexOf('if ($Persistent) {'))+fixture);
  const result=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-STA','-ExecutionPolicy','Bypass','-File',testPath],{encoding:'utf8',windowsHide:true,timeout:30000});
  assert.match(result,/WINDOW_GUARD_PASS/);
} finally { await fs.rm(path.join(temp,'guard.ps1'),{force:true}); await fs.rmdir(temp); }
console.log('PASS: edited clipboard message, explicitly eligible recipient navigation without red-dot cycling, scheduled text/file, real visible/covered/minimized/off-screen Windows fixtures. No WeChat recipients contacted.');

