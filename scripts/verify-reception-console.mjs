import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createLocalServer} from '../server/app-server.mjs';
const root=path.resolve(import.meta.dirname,'..'),require=createRequire(import.meta.url),{_electron}=require(require.resolve('playwright-core',{paths:[root,path.resolve(root,'../rea-runtime')]}));
const directory=await fs.mkdtemp(path.join(root,'verification/console-'));
const regions={contacts:{x:.05,y:.1,width:.25,height:.85},header:{x:.32,y:.05,width:.6,height:.07},messages:{x:.32,y:.13,width:.66,height:.6},composer:{x:.32,y:.75,width:.66,height:.2}};
const image=lines=>'data:image/svg+xml;base64,'+Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="270" height="900"><rect width="270" height="900" fill="#f4f6f5"/>'+lines.map((line,i)=>'<rect x="0" y="'+i*130+'" width="270" height="120" fill="'+(i%2?'#eef4ef':'#ffffff')+'"/><circle cx="30" cy="'+(i*130+40)+'" r="18" fill="#9ab3a1"/><text x="60" y="'+(i*130+42)+'" font-size="16" fill="#203d2a">'+line+'</text>').join('')+'</svg>').toString('base64');
const trace=[];let pageIndex=0,previewCalls=0;
const rows=[['合成客户甲','待确认会话'],['合成客户乙','合成项目群']];
const service=createLocalServer({dataDirectory:path.join(directory,'data'),port:0,
  recognitionCapture:async direction=>{trace.push(direction||'capture');if(direction==='down')pageIndex=1;if(direction==='up')pageIndex=0;const crop=image(rows[pageIndex]);return {ok:true,window:{handle:'100',processId:100,width:1000,height:900},regions,image:crop,contacts_image:crop};},
  recognitionRecognize:async()=>rows[pageIndex].map((title,i)=>({title,type:title==='待确认会话'?'unknown':title.includes('群')?'group':'private',rect:{x:0,y:i*130/900,width:1,height:120/900}})),
  previewHandler:async()=>{previewCalls++;return {model:'synthetic-model',local_decision:{decision:'reply',contents:[{type:'text',text:'这是合成测试回复，未发送到微信。'}]}};}});
service.store.state.requests.push({id:'synthetic-1',platform:'wechat',occurred_at:Date.now()/1000,model_request_id:'synthetic-request',conversation_title:'合成日志客户',decision:'reply',incoming_summary:'合成来信',draft_text:'合成草稿',latency_ms:420});
service.store.state.executions.push({request_id:'synthetic-request',result:'discarded',reason:'合成测试：聊天内容变化，草稿已作废。'});service.store.save();
const report={status:'FAIL',syntheticDataOnly:true,realWechatMessagesSent:0,checks:[]},errors=[];let app,page;
const pass=value=>{report.checks.push(value);console.log('PASS: '+value);};
try{
  await service.listen();const server='http://127.0.0.1:'+service.server.address().port;
  const env={...process.env,YIJIAN_LOCAL_TOKEN:service.store.token,LUMAFLOW_TEST_PROFILE:path.join(directory,'profile'),LUMAFLOW_TEST_SERVER:server};delete env.ELECTRON_RUN_AS_NODE;
  app=await _electron.launch({executablePath:path.join(root,'app/LumaFlow.exe'),env,timeout:30000});page=await app.firstWindow();page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));
  await page.locator('.settings-nav').getByRole('button',{name:'平台设置',exact:true}).click();
  const panel=page.getByRole('region',{name:'微信接待控制台'});await panel.locator('.lf-console-summary').getByText('本地通用助理',{exact:true}).waitFor();
  const actualRuntime=await page.evaluate(()=>window.lumaflow.getState());assert.equal(actualRuntime.operationMode,'agent');
  await panel.getByRole('button',{name:'启动接待',exact:true}).waitFor();
  report.runtimePlatform=actualRuntime.platform;
  assert.equal(await panel.getByRole('button',{name:'启动接待',exact:true}).isEnabled(),true);
  await app.evaluate(({ipcMain,BrowserWindow},initial)=>{
    globalThis.__consoleCommandCalls=[];globalThis.__consoleRuntime={...initial};const original=ipcMain._invokeHandlers.get('runtime:command');ipcMain.removeHandler('runtime:command');
    ipcMain.handle('runtime:command',async(event,command)=>{if(!['start','stop'].includes(command.type))return original(event,command);globalThis.__consoleCommandCalls.push(command.type);globalThis.__consoleRuntime={...globalThis.__consoleRuntime,isRunning:command.type==='start'};BrowserWindow.getAllWindows()[0].webContents.send('runtime:state',globalThis.__consoleRuntime);return globalThis.__consoleRuntime;});
  },actualRuntime);
  await panel.getByRole('button',{name:'启动接待',exact:true}).click();await panel.getByText('接待运行中',{exact:true}).waitFor();await panel.getByRole('button',{name:'停止接待',exact:true}).click();await panel.getByText('尚未启动接待',{exact:true}).waitFor();assert.deepEqual(await app.evaluate(()=>globalThis.__consoleCommandCalls),['start','stop']);
  pass('Quick controls dispatch Start and Stop to an isolated fake executor while the real native host stays stopped');
  await panel.getByRole('tab',{name:'人设与指令',exact:true}).click();await panel.getByLabel('代表的商家',{exact:true}).fill('合成商家');await panel.getByLabel('接待口吻预设').selectOption('1');await panel.getByRole('button',{name:'保存接待设置',exact:true}).click();
  await panel.getByText('名单与接待要求已保存。',{exact:true}).waitFor();assert.equal(service.store.state.agents[0].reply_policy.company_name,'合成商家');
  pass('Business preset and merchant identity persist through desktop IPC to the isolated backend');
  await panel.getByRole('tab',{name:'接待名单',exact:true}).click();await page.screenshot({path:path.join(root,'verification/reception-console.png')});
  await panel.getByRole('button',{name:'从最近聊天添加',exact:true}).click();const picker=page.getByRole('dialog',{name:'添加托管好友',exact:true});
  await picker.getByRole('button',{name:'连接并读取最近聊天',exact:true}).click();await picker.getByRole('button',{name:'选择 合成客户甲',exact:true}).click();assert.equal(service.store.state.rules[0].allow_titles.length,0);
  await picker.getByRole('button',{name:'选择 待确认会话',exact:true}).click();await picker.getByRole('alert').filter({hasText:'确认'}).waitFor();await picker.getByLabel('待确认会话会话类型',{exact:true}).selectOption('private');await picker.getByRole('button',{name:'选择 待确认会话',exact:true}).click();await picker.getByLabel('待确认会话会话类型',{exact:true}).selectOption('group');
  await picker.getByRole('button',{name:'向下滚动',exact:true}).click();await picker.getByRole('button',{name:'选择 合成客户乙',exact:true}).click();await picker.getByText('已选 3 位',{exact:true}).waitFor();
  await picker.getByLabel('手动输入微信备注或昵称').fill('手动客户');await picker.getByRole('button',{name:'加入待选',exact:true}).click();await picker.getByText('已选 4 位',{exact:true}).waitFor();
  assert.equal(await picker.locator('.lf-recent-scroll').evaluate(el=>el.scrollHeight>el.clientHeight),true);
  const beforeWheel=trace.length;await picker.locator('.lf-recent-scroll').hover();await page.mouse.wheel(0,-140);await page.waitForTimeout(220);assert.equal(trace.length,beforeWheel);await picker.getByRole('button',{name:'向上滚动',exact:true}).click();await picker.getByRole('button',{name:'选择 合成客户甲',exact:true}).waitFor();assert.equal(await picker.getByRole('button',{name:'选择 合成客户甲',exact:true}).getAttribute('aria-pressed'),'true');
  await page.screenshot({path:path.join(root,'verification/reception-contact-picker.png')});await picker.getByRole('button',{name:'确认加入托管',exact:true}).click();await picker.waitFor({state:'hidden'});
  await panel.getByText('所选好友已加入允许接待名单。',{exact:true}).waitFor();assert.deepEqual(service.store.state.rules[0].allow_titles,['合成客户甲','待确认会话','合成客户乙','手动客户']);assert.equal(service.store.state.receptionChatTypes.find(x=>x.title==='待确认会话').type,'group');assert(trace.includes('down')&&trace.includes('up'));
  pass('Screenshot hit targets, type confirmation, scroll buttons, wheel, preview scrollbar, retained multi-selection and manual input commit only after confirmation');
  await panel.getByRole('button',{name:'连接与识别区',exact:true}).click();const recognition=page.getByRole('dialog',{name:'连接微信与识别区',exact:true});await recognition.getByRole('button',{name:'连接微信并识别',exact:true}).click();await recognition.getByLabel('最近聊天列表x',{exact:true}).fill('0.06');await recognition.getByRole('button',{name:'保存识别区',exact:true}).click();await recognition.getByText('微信连接与识别区已保存。下次启动托管时使用。',{exact:true}).waitFor();assert.equal(JSON.parse(await fs.readFile(path.join(directory,'data/wechat-recognition.json'),'utf8')).regions.contacts.x,.06);await page.screenshot({path:path.join(root,'verification/reception-recognition-regions.png')});await recognition.getByRole('button',{name:'关闭',exact:true}).click();await recognition.waitFor({state:'hidden'});
  pass('Connection frame and editable region coordinates persist with the exact window binding');
  await panel.getByRole('tab',{name:'回复测试',exact:true}).click();await panel.getByLabel('好友备注或群名称',{exact:true}).fill('合成客户甲');await panel.getByLabel('客户发来的消息').fill('你好');await panel.getByRole('button',{name:'生成测试回复',exact:true}).click();await panel.getByText('这是合成测试回复，未发送到微信。',{exact:true}).waitFor();assert.equal(previewCalls,1);
  await panel.getByLabel('会话类型',{exact:true}).selectOption('group');await panel.getByRole('button',{name:'生成测试回复',exact:true}).click();await panel.getByText('这条群消息没有 @ 本账号，实际托管会保持当前会话，不切换也不回复。',{exact:true}).waitFor();assert.equal(previewCalls,1);await page.screenshot({path:path.join(root,'verification/reception-reply-preview.png')});
  pass('Sandbox generates a visible unsent preview and skips unmentioned groups without a model call');
  await panel.getByRole('tab',{name:'运行日志',exact:true}).click();await panel.getByText('合成日志客户',{exact:true}).waitFor();await panel.getByText('合成测试：聊天内容变化，草稿已作废。',{exact:true}).waitFor();await panel.getByLabel('搜索运行日志').fill('不存在');await panel.getByText('暂无符合条件的接待记录。',{exact:true}).waitFor();await panel.getByLabel('搜索运行日志').fill('');await panel.getByRole('button',{name:'清空显示',exact:true}).click();assert.equal(service.store.state.requests.length,1);
  pass('Logs show saved discard reasons and filtering or clearing the view preserves history');
  await panel.getByRole('tab',{name:'接待名单',exact:true}).click();await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1024,780));assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await page.screenshot({path:path.join(root,'verification/reception-console-compact.png')});
  await page.reload();await page.locator('.settings-nav').getByRole('button',{name:'平台设置',exact:true}).click();await panel.getByText('合成客户甲',{exact:true}).waitFor();assert.equal(service.store.state.executions.length,1);assert.equal((await page.evaluate(()=>window.lumaflow.getState())).isRunning,false);assert.deepEqual(errors,[]);
  pass('Compact layout has no horizontal overflow, saved contacts survive reload, and no native host or real send is started');report.status='PASS';
}catch(error){report.error=error.stack;report.consoleErrors=errors;process.exitCode=1;await page?.screenshot({path:path.join(root,'verification/reception-console-failure.png')}).catch(()=>{});}
finally{if(app)await app.close();service.server.closeAllConnections();if(service.server.listening)await new Promise(resolve=>service.server.close(resolve));await fs.writeFile(path.join(root,'verification/reception-console-report.json'),JSON.stringify({...report,verifiedAt:new Date().toISOString()},null,2));console.log(JSON.stringify(report,null,2));}
