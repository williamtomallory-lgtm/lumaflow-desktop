import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {generateText,extractUnreadCandidates} from './model-adapter.mjs';
import {poolStatus} from './model-pool.mjs';
import {createLocalServer} from './app-server.mjs';

async function fixture(run) {
 const hits=[];
 const server=createServer(async(req,res)=>{let raw='';for await(const part of req)raw+=part;const body=JSON.parse(raw);hits.push(body.model);res.setHeader('content-type','application/json');
 if(body.model==='limited'){res.statusCode=429;res.end(JSON.stringify({error:{message:'test-secret-must-not-escape'}}));}
 else if(body.model==='limited-empty'){res.statusCode=429;res.end();}
 else res.end(JSON.stringify({model:body.model,choices:[{message:{content:body.model==='vision'?JSON.stringify({candidates:[]}):raw.includes('LUMAFLOW_OK')?'LUMAFLOW_OK':'synthetic answer'}}]}));});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const baseUrl='http://127.0.0.1:'+server.address().port+'/v1';
 const providers=['limited','limited-empty','good','excluded','text','vision'].map(id=>({id,name:id,model:id,baseUrl,apiKey:'test-secret-must-not-escape',supportsVision:id!=='text'}));
 const config={providers,selectedProviderId:'limited',modelPool:{enabled:true,providerIds:['limited','good']}};
 try{await run(config,hits);}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}
test('custom APIs join only explicitly selected pool; rate limited member cools down and next receives request',()=>fixture(async(config,hits)=>{
 assert.equal((await generateText({prompt:'synthetic',config})).text,'synthetic answer');
 assert.deepEqual(hits,['limited','good']);
 const status=poolStatus(config);assert.equal(status.members[0].available,false);assert.equal(status.members[1].successes,1);
 assert(!JSON.stringify(status).includes('test-secret'));assert(!JSON.stringify(status).includes('/v1'));
 await generateText({prompt:'synthetic',config});assert.deepEqual(hits,['limited','good','good']);
}));
test('single connection mode and explicit tests never silently use pool fallback',()=>fixture(async(config,hits)=>{
 config.modelPool.enabled=false;
 await assert.rejects(generateText({prompt:'synthetic',config}),error=>error.code==='MODEL_RATE_LIMITED');assert.deepEqual(hits,['limited']);
 config.modelPool.enabled=true;
 await assert.rejects(generateText({prompt:'synthetic',config:{...config,provider:config.providers[0]}}));assert.deepEqual(hits,['limited','limited']);
}));
test('an empty upstream 429 still applies rate limit cooldown and uses the next member',()=>fixture(async(config,hits)=>{
 config.selectedProviderId='limited-empty';
 config.modelPool.providerIds=['limited-empty','good'];
 await generateText({prompt:'synthetic',config});
 assert.deepEqual(hits,['limited-empty','good']);
 const limited=poolStatus(config).members.find(member=>member.id==='limited-empty');
 assert.equal(limited.lastErrorCode,'MODEL_RATE_LIMITED');
 assert.equal(limited.available,false);
}));
test('text only members never receive image input and cancellation prevents any request',()=>fixture(async(config,hits)=>{
 config.modelPool.providerIds=['text','vision'];config.selectedProviderId='text';
 await extractUnreadCandidates({requestBody:{input:[{role:'user',content:[{type:'input_image',image_url:'data:image/png;base64,YWJj'}]}]},config});
 assert.deepEqual(hits,['vision']);
 const abort=new AbortController();abort.abort();await assert.rejects(generateText({prompt:'synthetic',config,signal:abort.signal}),e=>e.code==='MODEL_CANCELLED');assert.deepEqual(hits,['vision']);
 config.modelPool.providerIds=['text'];await assert.rejects(extractUnreadCandidates({requestBody:{input:[{role:'user',content:[{type:'input_image',image_url:'data:image/png;base64,YWJj'}]}]},config}),e=>e.code==='MODEL_POOL_UNAVAILABLE');
}));
test('pool configuration persists without returning keys, supports old clients, and rejects empty active pool',async()=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'lumaflow-model-pool-'));
 const service=createLocalServer({dataDirectory:directory,port:0,layaService:{status:()=>({ready:false}),stop(){}}});
 service.server.listen(0,'127.0.0.1');await once(service.server,'listening');
 const token=(await fs.readFile(path.join(directory,'local-token.txt'),'utf8')).trim();
 const request=async(method,body)=>{const r=await fetch('http://127.0.0.1:'+service.server.address().port+'/local/config',{method,headers:{authorization:'Bearer '+token,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,data:await r.json()};};
 try {
  const providers=[{id:'custom',name:'Synthetic',baseUrl:'https://example.invalid/v1',model:'synthetic',apiKey:'synthetic-secret-key',supportsVision:false}];
  let response=await request('PUT',{providers,selectedProviderId:'custom',modelPool:{enabled:true,providerIds:['custom']}});assert.equal(response.status,200);assert.equal(response.data.data.config.providers[0].hasApiKey,true);assert(!JSON.stringify(response.data).includes('synthetic-secret-key'));
  response=await request('PUT',{providers:[{...providers[0],apiKey:''}],selectedProviderId:'custom'});assert.equal(response.data.data.config.modelPool.enabled,true);assert.equal(response.data.data.config.providers[0].hasApiKey,true);
  response=await request('PUT',{providers,modelPool:{enabled:true,providerIds:[]}});assert.equal(response.status,400);
  response=await request('PUT',{providers,modelPool:{enabled:true,providerIds:['absent']}});assert.equal(response.status,400);
  assert.equal(JSON.parse(await fs.readFile(path.join(directory,'local-state.json'),'utf8')).config.modelPool.providerIds[0],'custom');
 } finally { service.server.closeAllConnections();await new Promise(resolve=>service.server.close(resolve));assert.equal(path.dirname(directory),os.tmpdir());await fs.rm(directory,{recursive:true,force:true}); }
});
test('saved text tests appear in pool status without affecting routing or testing other members',()=>fixture(async(config,hits)=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'lumaflow-model-probe-'));
 const app=createLocalServer({dataDirectory:directory,port:0,layaService:{status:()=>({ready:false}),stop(){}}});
 app.store.state.config=config;
 await app.listen();
 const origin='http://127.0.0.1:'+app.server.address().port;
 const headers={authorization:'Bearer '+app.store.token,'content-type':'application/json'};
 const probe=body=>fetch(origin+'/local/providers/inference-test',{method:'POST',headers,body:JSON.stringify(body)});
 try {
  const reply=await probe({providerId:'good',mode:'text'});
  assert.equal((await reply.json()).data.verified,true);
  assert.deepEqual(hits,['good']);
  assert.equal((await probe({providerId:'text',mode:'vision'})).status,400);
  assert.deepEqual(hits,['good']);
  const status=await (await fetch(origin+'/local/model-pool/status',{headers})).json();
  const good=status.data.members.find(member=>member.id==='good');
  assert.equal(good.requests,0);
  assert.equal(good.lastProbe.mode,'text');
  assert.equal(good.lastProbe.verified,true);
  assert.equal(config.selectedProviderId,'limited');
 } finally {
  app.server.closeAllConnections();
  await new Promise(resolve=>app.server.close(resolve));
  assert.equal(path.dirname(directory),os.tmpdir());
  await fs.rm(directory,{recursive:true,force:true});
 }
}));
