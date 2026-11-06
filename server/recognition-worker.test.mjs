import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {runRecognitionWorker} from './recognition-worker.mjs';
test('cancelling recognition stops its own worker before accepting a new read',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'lf-recognition-cancel-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const workerPath=path.join(root,'worker.cjs'),marker=path.join(root,'started.json');
  await fs.writeFile(workerPath,`const fs=require('node:fs');fs.writeFileSync(process.argv[2],String(process.pid));const timer=setTimeout(()=>{},10000);process.on('message',value=>{if(value.type==='cancel'){clearTimeout(timer);console.log(JSON.stringify({ok:false,error:'cancelled'}));process.disconnect();}});`);
  const controller=new AbortController(),pending=runRecognitionWorker({root,workerPath,direction:marker,configPath:'test',signal:controller.signal});
  const rejected=assert.rejects(pending,/已停止/);
  for(let i=0;i<100;i++){if(await fs.stat(marker).catch(()=>null))break;await new Promise(r=>setTimeout(r,10));}
  const pid=Number(await fs.readFile(marker,'utf8'));controller.abort();await rejected;
  assert.throws(()=>process.kill(pid,0));
  await fs.writeFile(workerPath,`console.log(JSON.stringify({ok:true,rows:[]}));process.disconnect();`);
  assert.deepEqual(await runRecognitionWorker({root,workerPath,configPath:'test'}),{ok:true,rows:[]});
});
test('recognition timeout asks the worker to stop and returns a readable error',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'lf-recognition-timeout-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const workerPath=path.join(root,'worker.cjs');
  await fs.writeFile(workerPath,`process.on('message',value=>{if(value.type==='cancel'){console.log(JSON.stringify({ok:false}));process.disconnect();}});`);
  await assert.rejects(runRecognitionWorker({root,workerPath,configPath:'test',timeoutMs:100}),/超时.*已保留/);
});
