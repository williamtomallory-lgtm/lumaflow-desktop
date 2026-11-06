import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';
import fs from 'node:fs/promises';
const execute=promisify(execFile);
export function createWechatWindowController({root,stateDirectory,invoke,onChange=()=>{}}){
  let working=false,last={hidden:false,recoverable:false},idle=Promise.resolve(),finishIdle;
  const stateFile=path.join(stateDirectory,'wechat-window-state.json');
  async function native(action){
    await fs.mkdir(stateDirectory,{recursive:true});
    const {stdout}=await execute(path.join(root,'runtime/node.exe'),[path.join(root,'scripts/wechat-window-worker.cjs'),action],{windowsHide:true,timeout:20000,maxBuffer:65536,env:{...process.env,NODE_PATH:path.join(root,'app/resources/app/node_modules'),LUMAFLOW_WECHAT_OFFSCREEN_STATE:stateFile}});
    return JSON.parse(stdout);
  }
  const controller={snapshot:()=>({...last,working}),async restoreWhenIdle(){while(working)await idle;return controller.run('restore');},async run(action){
    if(!['get','hide','restore'].includes(action))throw Error('窗口操作无效。');
    if(working)throw Error('微信窗口正在调整，请稍候。');
    working=true;idle=new Promise(resolve=>{finishIdle=resolve;});
    try{const next=await (invoke||native)(action);if(!next?.ok)throw Error(next?.error||'微信窗口操作失败。');last={hidden:next.hidden===true,recoverable:next.recoverable===true,stale:next.stale===true};onChange(last);return last;}
    finally{working=false;finishIdle();}
  }};return controller;
}
