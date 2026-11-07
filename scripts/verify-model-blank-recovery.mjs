import fs from 'node:fs/promises';import path from 'node:path';import{createRequire}from'node:module';import assert from 'node:assert/strict';import{createLocalServer}from'../server/app-server.mjs';
const root=process.cwd(),require=createRequire(import.meta.url),{_electron}=require(require.resolve('playwright-core',{paths:[root,path.resolve(root,'../rea-runtime')]}));
const directory=await fs.mkdtemp(path.join(root,'verification/model-blank-recovery-')),service=createLocalServer({dataDirectory:path.join(directory,'data'),port:0});await service.listen();
const report={status:'FAIL',syntheticOnly:true,messagesSent:0};let app;
try{
 const env={...process.env,LUMAFLOW_TEST_PROFILE:path.join(directory,'profile'),LUMAFLOW_TEST_SERVER:'http://127.0.0.1:'+service.server.address().port,YIJIAN_LOCAL_TOKEN:service.store.token};delete env.ELECTRON_RUN_AS_NODE;
 app=await _electron.launch({executablePath:path.join(root,'app/LumaFlow.exe'),env,timeout:30000});const page=await app.firstWindow();page.setDefaultTimeout(14000);let requests=0;
 await page.route('**/local/health?embedded=1*',async route=>{requests++;if(requests===1)await route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><body></body>'});else await route.continue();});
 await page.locator('.settings-nav').getByRole('button',{name:'模型与 API',exact:true}).click();
 await page.locator('.lf-inline-loading').waitFor();await page.evaluate(()=>window.postMessage({type:'lf:model-settings-ready'},'*'));
 assert.equal(await page.locator('.lf-inline-loading').count(),1);
 await page.getByRole('alert').filter({hasText:'模型与 API 页面加载超时'}).waitFor();await page.screenshot({path:'verification/model-blank-error.png'});
 await page.getByRole('button',{name:'重试',exact:true}).click();await page.frameLocator('.lf-model-iframe').getByRole('tab',{name:'自动选择池',exact:true}).waitFor();
 await page.waitForFunction(()=>!document.querySelector('.lf-inline-loading'));assert.equal(await page.getByRole('alert').count(),0);assert.equal((await page.evaluate(()=>window.lumaflow.getState())).isRunning,false);
 await page.screenshot({path:'verification/model-blank-recovered.png'});Object.assign(report,{status:'PASS',frameRequests:requests,checks:['A loaded empty frame keeps visible loading feedback','An unrelated ready message is ignored','A missing child readiness signal shows a timeout and retry button','Retry mounts the real settings page and removes loading only after its readiness signal','Native hosting stays stopped']});
}catch(error){report.error=error.message;process.exitCode=1;}finally{if(app)await app.close();service.server.closeAllConnections();await new Promise(resolve=>service.server.close(resolve));await fs.writeFile('verification/model-blank-recovery-report.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));}
