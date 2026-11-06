export function installRuntimeJournal({server,token,runtime,subscribe}){
  let last='',queued=0;
  return subscribe(()=>{
    const state=runtime(),signature=JSON.stringify([state.phase,state.isRunning,state.errorMessage,state.noticeMessage]);if(signature===last)return;last=signature;if(queued>=4)return;
    const labels={starting:'正在连接并启动接待',stopped:'接待已停止',observing:'正在识别微信画面',thinking:'正在生成回复',generating:'正在生成回复',sending:'正在发送并核对回执',waiting:'等待新来信',idle:'等待新来信',error:'接待需要处理'};
    const message=state.errorMessage||state.noticeMessage||labels[state.phase]||'接待状态已更新';
    queued++;void fetch(server+'/local/reception/event',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({level:state.errorMessage?'error':'info',message,title:state.currentConversation==='—'?'':state.currentConversation,phase:state.phase}),signal:AbortSignal.timeout(3000)}).catch(()=>{}).finally(()=>queued--);
  });
}
