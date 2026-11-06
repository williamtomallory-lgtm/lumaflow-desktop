import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createStore} from './store.mjs';
import {createInboxService} from './inbox-service.mjs';
import {createReceptionService} from './reception-service.mjs';
import {defaultWechatBlacklist} from './reception-defaults.mjs';
import {createWechatWindowController} from '../client/wechat-window-controller.mjs';
const record=(id,external,title='合成客户',extra={})=>({id,model_request_id:id,platform:'wechat',account_label:'合成账号',conversation_title:title,conversation_external_id:external,incoming_summary:'来信 '+id,draft_text:'草稿 '+id,occurred_at:Number(id.replace(/\D/g,''))||1,decision:'reply',message_context:{conversation_type:'private',sender_names:[title],mentioned_names:[]},...extra});
async function setup(t){const directory=await fs.mkdtemp(path.join(os.tmpdir(),'lf-v08-test-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));return createStore(directory);}
test('default blacklist migrates once, preserves custom entries and later explicit edits',async t=>{
  const store=await setup(t);assert.deepEqual(store.state.rules[0].deny_titles,[...defaultWechatBlacklist]);store.state.rules[0].deny_titles=['自定义屏蔽'];store.save();assert.deepEqual(createStore(store.dataDirectory).state.rules[0].deny_titles,['自定义屏蔽']);
  delete store.state.migrations;store.save();assert.deepEqual(createStore(store.dataDirectory).state.rules[0].deny_titles,[...defaultWechatBlacklist,'自定义屏蔽']);
});
test('manual consolidation persists classification and deduplicates future observations without modifying routing or receipts',async t=>{
  const store=await setup(t);store.state.requests=[record('r1','visual-a'),record('r2','visual-b'),record('r3','other','其他客户')];store.state.executions=[{request_id:'r1',result:'sent'},{request_id:'r2',result:'discarded'}];const original=structuredClone(store.state.requests),rules=structuredClone(store.state.rules),inbox=createInboxService({store});
  const list=inbox.conversations(),selected=list.filter(x=>x.title==='合成客户');assert.equal(selected.length,2);assert(selected.every(x=>x.possibleDuplicateCount===1));
  const summaries=inbox.handle({pathname:'/local/inbox',method:'GET',query:new URLSearchParams()}).conversations.filter(x=>x.title==='合成客户');
  const result=inbox.handle({pathname:'/local/inbox/merge',method:'POST',body:{ids:summaries.map(x=>x.id),targetId:summaries[0].id,versions:Object.fromEntries(summaries.map(x=>[x.id,x.deleteVersion]))}});
  assert.equal(result.conversation.recordCount,2);assert.equal(result.recordsPreserved,true);assert.deepEqual(store.state.requests,original);assert.deepEqual(store.state.rules,rules);assert.equal(store.state.executions.length,2);
  store.state.requests.push(record('r4','visual-a'));store.save();const reloaded=createInboxService({store:createStore(store.dataDirectory)});assert.equal(reloaded.conversations().filter(x=>x.title==='合成客户').length,1);assert.equal(reloaded.conversations().find(x=>x.title==='合成客户').records.length,3);
});
test('merge refuses changed records, cross-account and incompatible types; failed writes roll back aliases',async t=>{
  const store=await setup(t);store.state.requests=[record('r1','a'),record('r2','b')];const service=createInboxService({store});const rows=service.handle({pathname:'/local/inbox',method:'GET',query:new URLSearchParams()}).conversations;
  const body={ids:rows.map(x=>x.id),targetId:rows[0].id,versions:Object.fromEntries(rows.map(x=>[x.id,x.deleteVersion]))};
  store.state.requests.push(record('r3','a'));assert.throws(()=>service.handle({pathname:'/local/inbox/merge',method:'POST',body}),/新记录/);store.state.requests.pop();
  const save=store.save;store.save=()=>{throw Error('write failed');};assert.throws(()=>service.handle({pathname:'/local/inbox/merge',method:'POST',body}),/write failed/);assert.equal(store.state.conversationMergeAliases,undefined);assert.equal(service.conversations().length,2);store.save=save;
  store.state.requests[1].account_label='另一账号';const changed=service.handle({pathname:'/local/inbox',method:'GET',query:new URLSearchParams()}).conversations;assert.throws(()=>service.handle({pathname:'/local/inbox/merge',method:'POST',body:{ids:changed.map(x=>x.id),targetId:changed[0].id,versions:Object.fromEntries(changed.map(x=>[x.id,x.deleteVersion]))}}),/同一接待账号/);
});
test('runtime journal redacts provider secrets, caps events and keeps previews outside send records',async t=>{
  const store=await setup(t),service=createReceptionService({store});store.state.config.providers[0].apiKey='secret-example-123';
  store.save=()=>{throw Error('phase logging must not rewrite the business or knowledge store');};
  await service.handle({pathname:'/local/reception/event',method:'POST',body:{message:'API secret-example-123 Bearer secret-value',level:'error',title:'合成客户'}});
  const result=await service.handle({pathname:'/local/reception/logs',method:'GET'});assert.equal(result.logs[0].status,'failed');assert.doesNotMatch(JSON.stringify(result),/secret-example-123|secret-value/);assert.equal(store.state.requests.length+store.state.executions.length,0);
  assert.match(await fs.readFile(path.join(store.dataDirectory,'runtime-events.jsonl'),'utf8'),/已隐藏/);assert.equal((await createReceptionService({store}).handle({pathname:'/local/reception/logs',method:'GET'})).logs.length,1);
});
test('window controller serializes hide/restore, reports errors and never changes state after a failed native action',async t=>{
  let release,fail=false;const controller=createWechatWindowController({root:'unused',stateDirectory:'unused',invoke:async action=>{if(action==='hide')await new Promise(resolve=>{release=resolve;});if(fail)return {ok:false,error:'capture failed'};return {ok:true,hidden:action==='hide',recoverable:action==='hide'};}});
  const pending=controller.run('hide');await assert.rejects(controller.run('restore'),/正在调整/);release();assert.equal((await pending).hidden,true);fail=true;await assert.rejects(controller.run('restore'),/capture failed/);assert.equal(controller.snapshot().hidden,true);fail=false;assert.equal((await controller.run('restore')).hidden,false);
});
test('quit recovery waits for an in-flight status action before restoring the window',async()=>{
  let release;const trace=[],controller=createWechatWindowController({root:'unused',stateDirectory:'unused',invoke:async action=>{trace.push(action);if(action==='get')await new Promise(resolve=>{release=resolve;});return {ok:true,hidden:false,recoverable:false};}});
  const reading=controller.run('get'),restoring=controller.restoreWhenIdle();assert.deepEqual(trace,['get']);release();await Promise.all([reading,restoring]);assert.deepEqual(trace,['get','restore']);
});
