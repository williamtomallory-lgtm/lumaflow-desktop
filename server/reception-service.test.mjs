import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createStore} from './store.mjs';
import {createRecognitionService,validateRecognition} from './wechat-recognition-service.mjs';
import {createReceptionService} from './reception-service.mjs';
import {replyPolicy} from './reply-policy.mjs';
import {contactPreviewRows} from '../client/wechat-recognition-panel.mjs';
const config={window:{handle:'100',processId:100,width:1000,height:800},regions:{contacts:{x:.05,y:.1,width:.25,height:.8},header:{x:.32,y:.05,width:.6,height:.07},messages:{x:.32,y:.13,width:.66,height:.6},composer:{x:.32,y:.75,width:.66,height:.2}}};
async function setup(t){const directory=await fs.mkdtemp(path.join(os.tmpdir(),'lf-reception-test-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));return createStore(directory);}

test('contact preview rejects malformed geometry before rendering and requires explicit conversation type',()=>{
  const valid={title:'客户甲',type:'untrusted',rect:{x:0,y:.1,width:1,height:.1}};
  const rows=contactPreviewRows([null,{title:'无位置'},{...valid,title:'越界',rect:{x:0,y:.95,width:1,height:.2}},valid,{...valid}]);
  assert.equal(rows.length,1);assert.equal(rows[0].title,'客户甲');assert.equal(rows[0].type,'unknown');
  assert.throws(()=>contactPreviewRows(null),/上次列表已保留/);
});
test('recognition validates non-overlapping regions and binds saved dimensions and window',async t=>{
  const store=await setup(t),service=createRecognitionService({store});
  await service.handle({pathname:'/local/wechat/recognition',method:'PUT',body:config});
  assert.deepEqual((await service.read()).window,config.window);
  assert.throws(()=>validateRecognition({...config,regions:{...config.regions,header:{x:.3,y:.1,width:.6,height:.3}}}),/交叠/);
  assert.throws(()=>validateRecognition({...config,window:{...config.window,height:39}}),/主窗口/);
});
test('recent selection reads and scrolls explicit captures, commits only on confirmation and rolls back failed persistence',async t=>{
  const store=await setup(t),trace=[];
  const observedRow={title:'客户甲',type:'private',rect:{x:0,y:.1,width:1,height:.1}};
  const service=createRecognitionService({store,capture:async direction=>{trace.push(direction||'capture');return {...config,image:'test',contacts_image:'crop'};},recognize:async({image})=>{assert.equal(image,'crop');return [observedRow];}});
  const frame=await service.handle({pathname:'/local/wechat/frame',method:'POST'});
  assert.equal(store.state.rules[0].allow_titles.length,0);
  assert.deepEqual((await service.handle({pathname:'/local/wechat/contacts/recognize',method:'POST',body:{frame_id:frame.frame_id}})).rows,[observedRow]);
  await service.handle({pathname:'/local/wechat/contacts/scroll',method:'POST',body:{direction:'down'}});assert.deepEqual(trace,['capture','down']);
  await assert.rejects(service.handle({pathname:'/local/wechat/contacts/recognize',method:'POST',body:{frame_id:'expired'}}),/过期/);
  await service.handle({pathname:'/local/wechat/contacts/commit',method:'POST',body:{contacts:[{title:'客户甲',type:'private'},{title:'客户群',type:'group'}]}});
  assert.deepEqual(store.state.rules[0].allow_titles,['客户甲','客户群']);assert.equal(store.state.receptionChatTypes[1].type,'group');
  const actualSave=store.save;store.save=()=>{throw Error('write failed');};
  await assert.rejects(service.handle({pathname:'/local/wechat/contacts/commit',method:'POST',body:{contacts:[{title:'不应写入',type:'private'}]}}),/write failed/);store.save=actualSave;
  assert.deepEqual(store.state.rules[0].allow_titles,['客户甲','客户群']);assert.equal(store.state.requests.length+store.state.executions.length,0);
});
test('console settings persist the owning agent atomically and preserve schedules',async t=>{
  const store=await setup(t),service=createReceptionService({store});store.state.rules[0].schedule_enabled=true;
  const rule={...store.state.rules[0],allow_titles:['客户甲']},policy=replyPolicy({company_name:'测试店铺',tone:'简洁'});
  await service.handle({pathname:'/local/reception/settings',method:'PUT',body:{agent_id:1,rule,policy}});
  const reloaded=createStore(store.dataDirectory);assert.equal(reloaded.state.agents[0].reply_policy.company_name,'测试店铺');assert.equal(reloaded.state.rules[0].schedule_enabled,true);
  await assert.rejects(service.handle({pathname:'/local/reception/settings',method:'PUT',body:{agent_id:1,rule:{...rule,allow_titles:'bad'},policy:{...policy,company_name:'不应保存'}}}));
  await assert.rejects(service.handle({pathname:'/local/reception/settings',method:'PUT',body:{agent_id:2,rule,policy}}),/Agent 已变化/);
  assert.equal(store.state.agents[0].reply_policy.company_name,'测试店铺');
});

test('recent chat refresh keeps local names when classification stalls and recovers after capture failure',async t=>{
  const store=await setup(t);let broken=false,classificationSignal;
  const row={title:'已识别客户',type:'unknown',rect:{x:0,y:.1,width:1,height:.1}};
  const service=createRecognitionService({store,recognitionTimeoutMs:25,
    capture:async()=>{if(broken)throw Error('窗口暂不可读');return {...config,contacts_image:'crop',rows:[row,null,{title:'缺少位置'}]};},
    recognize:async({signal})=>{classificationSignal=signal;return new Promise(()=>{});}});
  const frame=await service.handle({pathname:'/local/wechat/frame',method:'POST'});
  assert.deepEqual(frame.rows,[row]);
  const result=await service.handle({pathname:'/local/wechat/contacts/recognize',method:'POST',body:{frame_id:frame.frame_id}});
  assert.equal(result.rows[0].title,row.title);assert.equal(result.rows[0].type,'unknown');assert.match(result.warning,/手动确认/);assert.equal(classificationSignal.aborted,true);
  broken=true;await assert.rejects(service.handle({pathname:'/local/wechat/frame',method:'POST'}),/暂不可读/);
  broken=false;assert.equal((await service.handle({pathname:'/local/wechat/frame',method:'POST'})).rows[0].title,row.title);
  assert.equal(store.state.rules[0].allow_titles.length,0);assert.equal(store.state.executions.length,0);
});
test('sandbox uses saved configuration without dispatch; unmentioned group avoids any model call',async t=>{
  const store=await setup(t);let calls=0;
  const service=createReceptionService({store,generate:async args=>{calls++;assert.equal(args.agent.id,1);return {model:'synthetic',local_decision:{decision:'reply',contents:[{type:'text',text:'合成回复'}]}};}});
  const skipped=await service.handle({pathname:'/local/reception/preview',method:'POST',body:{chat_type:'group',name:'群',message:'你好'}});assert.equal(skipped.decision,'no_reply');assert.equal(calls,0);
  const preview=await service.handle({pathname:'/local/reception/preview',method:'POST',body:{name:'测试好友',message:'你好'}});assert.equal(preview.reply,'合成回复');assert.equal(preview.dispatched,false);assert.equal(preview.eligible,false);assert.equal(calls,1);assert.equal(store.state.requests.length+store.state.executions.length,0);
});
