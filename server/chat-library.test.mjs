import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createLocalServer } from './app-server.mjs';
import { createStore } from './store.mjs';

test('chat provider routing, attachment persistence, preview and explicit knowledge import', async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(),'lf-chat-library-'));
  const app = createLocalServer({dataDirectory: temp, port: 0});
  const calls = [];
  const model = http.createServer(async (req,res) => {
    const parts = [];
    for await (const part of req) parts.push(part);
    const payload = JSON.parse(Buffer.concat(parts)); calls.push(payload);
    res.setHeader('content-type','application/json');
    res.end(JSON.stringify({model:payload.model,choices:[{message:{content:'测试回答'}}]}));
  });
  try {
    await new Promise(resolve=>model.listen(0,'127.0.0.1',resolve)); await app.listen();
    const url='http://127.0.0.1:'+app.server.address().port;
    const modelUrl='http://127.0.0.1:'+model.address().port+'/v1';
    async function call(route,method='GET',body) {
      const res=await fetch(url+route,{method,headers:{authorization:'Bearer '+app.store.token,'content-type':'application/json'},body:body?JSON.stringify(body):undefined});
      const value=await res.json(); if (!res.ok) throw Error(value.msg); return value.data;
    }
    const providers = [{id:'local',name:'本地测试模型',model:'local-test',supportsVision:false},{id:'freellmapi-gateway',name:'云端网关',model:'online-test',supportsVision:true}]
      .map(p=>({...p,baseUrl:modelUrl,apiKey:'synthetic-test-only'}));
    await call('/local/config','PUT',{providers,selectedProviderId:'local',modelPool:{enabled:true,providerIds:['local']}});
    const root='/local/chats', lib=root+'/library';
    const options=await call(root+'/models');
    assert.deepEqual(options.providers.map(p=>p.source),['local','online','online']);
    assert.equal(options.selected, 'local');
    const guest = options.providers.find(p => p.id === 'inferway-qwen-guest');
    assert.ok(guest.anonymous && guest.research && !guest.vision);
    assert.ok(!JSON.stringify(options).includes('synthetic-test-only'));
    const content='灯罩直径为 43 厘米。';
    const upload=(name,base64)=>call(lib,'POST',{name,base64});
    const {file}=await upload('规格.txt',Buffer.from(content).toString('base64'));
    const pic='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jkXkAAAAASUVORK5CYII=';
    const {file:image}=await upload('灯罩.png',pic);
    const {file:rtf}=await upload('test.rtf',Buffer.from('{\\rtf1\\ansi fixture document}').toString('base64'));
    assert.match((await call(lib+'/'+rtf.id+'/preview')).text,/fixture document/);
    assert.equal((await call(lib+'/'+file.id+'/preview')).text,content);
    assert.equal((await call(lib+'/'+image.id+'/preview')).image,'data:image/png;base64,'+pic);
    assert.equal((await upload('规格.txt',Buffer.from(content).toString('base64'))).file.id,file.id);
    assert.equal((await call('/local/knowledge?agent_id=1')).documents.length,0);
    const {chat}=await call(root,'POST',{});
    const route=root+'/'+chat.id;
    const {message}=await call(route+'/messages','POST',{text:'读取附件',attachmentIds:[file.id,image.id],providerId:'local'});
    await assert.rejects(call(route+'/generate','POST',{messageId:message.id,providerId:'local'}),/图片/);
    const result=await call(route+'/generate','POST',{messageId:message.id,providerId:'freellmapi-gateway'});
    assert.equal(result.chat.messages.at(-1).model,'online-test');
    assert.equal(calls.length,1);
    assert.match(JSON.stringify(calls[0]),/灯罩直径为 43 厘米/);
    assert.match(JSON.stringify(calls[0]),/data:image\/png;base64/);
    const next=(await call(route+'/messages','POST',{text:'再说一下直径'})).message;
    await call(route+'/generate','POST',{messageId:next.id});
    assert.equal(calls.at(-1).model,'online-test');
    assert.match(JSON.stringify(calls.at(-1)),/灯罩直径为 43 厘米/);
    const second=(await call(root,'POST',{})).chat;
    const plain=(await call(root+'/'+second.id+'/messages','POST',{text:'你好',providerId:'local'})).message;
    await call(root+'/'+second.id+'/generate','POST',{messageId:plain.id});
    assert.equal(calls.at(-1).model,'local-test'); assert.doesNotMatch(JSON.stringify(calls.at(-1)),/灯罩直径/);
    assert.equal(app.store.state.config.selectedProviderId,'local');
    await assert.rejects(call(route+'/messages','POST',{text:'无效附件',attachmentIds:['missing']}),/找不到/);
    await Promise.all([1,2].map(()=>call(lib+'/'+file.id+'/knowledge','POST',{agentId:1})));
    await call(lib+'/'+image.id+'/knowledge','POST',{agentId:1,description:'海蓝色灯罩'});
    const kb=await call('/local/knowledge?agent_id=1&query='+encodeURIComponent('海蓝色'));
    assert.equal(kb.documents.length,2); assert.equal(kb.matches[0].file_name,'灯罩.png');
    await call('/local/knowledge/'+kb.matches[0].id+'/reindex','POST',{});
    await call('/local/knowledge/'+kb.matches[0].id,'DELETE');
    const shelf = await call(lib);
    assert.equal(shelf.files.length,3); assert.deepEqual(shelf.files.find(f=>f.id===image.id).imported,[]);
    assert.ok((await call(lib+'/'+image.id+'/preview')).image);
    const reopened = createStore(temp);
    assert.equal(reopened.state.chatLibrary.length,3); assert.equal(reopened.state.localChats[0].providerId,'freellmapi-gateway');
  } finally {
    await Promise.all([app.server,model].map(s=>new Promise(done=>s.close(done))));
    await rm(temp,{recursive:true,force:true});
  }
});
