import {fork} from 'node:child_process';
import path from 'node:path';
const failure=message=>Object.assign(Error(message),{statusCode:400});
export function runRecognitionWorker({root,configPath,direction,signal,timeoutMs=30000,workerPath=path.join(root,'scripts/wechat-recognition-worker.cjs')}){
  if(signal?.aborted)return Promise.reject(failure('读取已停止，原有列表和选择已保留。'));
  return new Promise((resolve,reject)=>{
    const child=fork(workerPath,[direction||'capture'],{execPath:process.execPath,windowsHide:true,silent:true,env:{...process.env,NODE_PATH:path.join(root,'app/resources/app/node_modules'),LUMAFLOW_RECOGNITION_PROBE:'1',LUMAFLOW_RECOGNITION_CONFIG:configPath}});
    let stdout='',bytes=0,stopped,forceTimer;
    const stop=error=>{
      if(stopped)return;stopped=error;
      if(child.connected)child.send({type:'cancel'},()=>{});
      forceTimer=setTimeout(()=>{if(child.exitCode===null)child.kill();},2000);
    };
    const abort=()=>stop(failure('读取已停止，原有列表和选择已保留。'));
    const timer=setTimeout(()=>stop(failure('读取微信超时，原有列表和选择已保留。请重试。')),timeoutMs);
    const cleanup=()=>{clearTimeout(timer);clearTimeout(forceTimer);signal?.removeEventListener('abort',abort);};
    signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
    child.stdout.setEncoding('utf8');child.stdout.on('data',chunk=>{bytes+=Buffer.byteLength(chunk);if(bytes>24*1024*1024)stop(failure('微信画面过大，请缩小窗口后重试。'));else stdout+=chunk;});
    child.stderr.on('data',()=>{});
    child.on('error',()=>{cleanup();reject(failure('微信读取组件暂不可用，请重试。'));});
    child.on('close',code=>{
      cleanup();if(stopped)return reject(stopped);
      if(code!==0)return reject(failure('微信读取未完成，原有列表已保留，请重试。'));
      try{const result=JSON.parse(stdout);if(!result.ok)throw failure(result.error||'请打开微信主窗口后重试。');resolve(result);}catch(error){reject(error.statusCode?error:failure('微信画面返回异常，原有列表已保留。'));}
    });
  });
}
