// Explicitly selected conversation only. This script has no paste/send/reply action.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { extractUnreadCandidates, extractKnowledgeQuery, handleReply } from '../server/model-adapter.mjs';
const root=path.resolve(import.meta.dirname,'..'),target=process.argv[2];
if(!target)throw Error('Specify the conversation to inspect.');
const require=createRequire(import.meta.url);process.env.NODE_PATH=path.join(root,'app/resources/app/node_modules');require('node:module').Module._initPaths();
const {WindowsDriver}=require('../app/resources/native/win32-local/windows-driver.cjs');
const {VisualState}=require('../app/resources/native/win32-local/visual-state.cjs');
const {selectEligibleUnread}=require('../client/native-wechat/unread-router.cjs');
const {PNG}=require('pngjs'),driver=new WindowsDriver('wechat'),visual=new VisualState('wechat');
const state=JSON.parse(await fs.readFile(path.join(root,'data/local-state.json'),'utf8'));
const config=state.config,rule=state.rules.find(row=>row.platform==='wechat'),agent=state.agents.find(row=>row.id===state.selectedAgents.wechat);
const report={readOnly:true,messagesSent:0,checks:[]};
const body=png=>({input:[{role:'user',content:[{type:'input_image',image_url:'data:image/png;base64,'+png.toString('base64')}]}]});
try{
  const frame=await driver.capture(),region=visual.layout(frame.image).conversationList;
  const x=Math.floor(region.x*frame.image.width),y=Math.floor(region.y*frame.image.height),width=Math.floor(region.width*frame.image.width),height=Math.floor(region.height*frame.image.height),crop=new PNG({width,height});
  PNG.bitblt(frame.image,crop,x,y,width,height,0,0);
  let selected;
  if(process.argv[3]==='--current') {
    const observed=await extractKnowledgeQuery({requestBody:body(frame.png),rule,config,signal:AbortSignal.timeout(20000)});
    assert.equal(observed.conversation,target);selected=frame;
    report.checks.push('Actual conversation title confirmed after the preceding navigation attempt');
  }else{
    const navigation=await extractUnreadCandidates({requestBody:body(PNG.sync.write(crop)),rule,known:state.receptionChatTypes||[],config,signal:AbortSignal.timeout(20000)});
    const candidate=navigation.candidates.find(row=>row.title===target);assert(candidate,'Selected chat is not a verified eligible unread candidate');
    report.checks.push('Actual unread candidate confirmed by the configured visual model');
    const runtime={driver,visual,agent:{navigationCandidates:async()=>({candidates:[candidate]}),observe:png=>extractKnowledgeQuery({requestBody:body(png),rule,config,signal:AbortSignal.timeout(20000)})},resolvedUnreadState:async()=>visual.unreadState(frame.image),ensureActive(){},publish(value){if(value.errorMessage)throw Error(value.errorMessage);}};
    selected=await selectEligibleUnread(runtime,frame,1);assert(selected,'Could not verify the selected conversation title');
    report.checks.push('Actual WeChat navigation completed and the resulting title matched');
  }
  await fs.writeFile(path.join(root,'verification/reception-repair-selected-private.png'),selected.png);
  const generated=await handleReply({requestBody:body(selected.png),platform:'wechat',agent,rule,config,retrieveKnowledge:async()=>[]});
  assert.equal(generated.local_decision.conversation,target);assert.equal(generated.local_decision.decision,'reply');assert(generated.local_decision.contents.some(row=>row.type==='text'&&row.text));
  report.checks.push('A reply draft was generated from the selected actual conversation, without dispatch');
  const fresh=await driver.capture(),layout=visual.layout(fresh.image),difference=visual.difference(selected.image,fresh.image,layout.latestMessages||layout.messages||layout.chat);
  report.guardDifference=difference;assert(difference<.002,'Chat changed while generating the draft; this case must be rechecked before sending');
  report.checks.push('The actual conversation remained stable across draft generation');
  report.status='PASS';
}catch(error){report.status='FAIL';report.error=error.message;process.exitCode=1;}
finally{driver.cancelPending();await fs.writeFile(path.join(root,'verification/reception-current-readonly-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));}
