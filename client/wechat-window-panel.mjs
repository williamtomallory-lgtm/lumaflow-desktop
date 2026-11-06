export function createWechatWindowComponents(ui){
  const {React,h,api,unwrap,Button,Modal,Icon}=ui;
  let state={hidden:false,recoverable:false,working:false,ready:false,error:''},timer,refreshing=false;const listeners=new Set();
  const publish=patch=>{state={...state,...patch};for(const listener of listeners)listener(state);};
  async function refresh(){if(refreshing||state.working)return;refreshing=true;try{publish({...unwrap(await api.localWechatWindow({action:'get'})),ready:true});}catch(error){publish({error:error.message,ready:true});}finally{refreshing=false;}}
  async function run(action){if(state.working)return;publish({working:true,error:''});try{const next=unwrap(await api.localWechatWindow({action}));publish(next);return next;}catch(error){publish({error:error.message});throw error;}finally{publish({working:false,ready:true});}}
  function useWechatWindow(){const [value,setValue]=React.useState(state);React.useEffect(()=>{listeners.add(setValue);if(listeners.size===1){void refresh();timer=setInterval(refresh,10000);}return()=>{listeners.delete(setValue);if(!listeners.size)clearInterval(timer);};},[]);return {state:value,refresh,run};}
  function WechatWindowTrigger(){
    const {state,run}=useWechatWindow(),[open,setOpen]=React.useState(false),[together,setTogether]=React.useState(false),[running,setRunning]=React.useState(false),[notice,setNotice]=React.useState('');
    React.useEffect(()=>{const stop=api.onState(value=>setRunning(value.isRunning));api.getState().then(value=>setRunning(value.isRunning));return stop;},[]);
    async function hide(){const next=await run('hide');if(next?.hidden){setNotice('微信已移至离屏区域。可从这里或系统托盘恢复。');if(together&&running){await api.localBackgroundEnter({});setOpen(false);}}}
    return h(React.Fragment,null,h(Button,{className:'lf-window-trigger','aria-label':'微信离屏与恢复',onClick:()=>setOpen(true)},h(Icon,{name:'platforms',size:17}),h('span',null,state.hidden?'微信已离屏':'隐藏微信')),
      open?h(Modal,{title:'微信离屏与恢复',busy:state.working,onClose:()=>setOpen(false)},h('p',{className:'lf-footnote'},'保存微信当前位置和大小，移出屏幕后继续通过窗口自身画面识别。恢复时放回原处。'),
        h('div',{className:'lf-window-status'},h(Icon,{name:'platforms',size:34}),h('div',null,h('strong',null,state.hidden?'微信已在离屏区域':state.stale?'原窗口已变化，请重新连接':'微信显示在桌面'),h('p',null,'LumaFlow 的托盘收起与微信离屏可以分别设置。'))),
        h('label',{className:'lf-background-option'},h('input',{type:'checkbox',checked:together,disabled:!running||state.hidden,onChange:event=>setTogether(event.target.checked)}),'隐藏微信后，同时把 LumaFlow 收起到托盘'),!running?h('p',{className:'lf-footnote'},'启动接待后可同时收起两个窗口；单独隐藏微信不会启动接待。'):null,
        h('p',{className:'lf-footnote'},'电脑需保持唤醒。发送时仍会核对微信焦点、会话标题与消息变化；窗口截图异常会停止本轮操作。退出 LumaFlow 时恢复微信，也可随时从托盘选择“恢复微信窗口”。'),
        state.error?h('p',{className:'lf-error',role:'alert'},state.error):null,notice?h('p',{className:'lf-notice',role:'status'},notice):null,
        h('div',{className:'lf-modal-actions'},h(Button,{dismiss:true,onClick:()=>setOpen(false)},'关闭'),h(Button,{onClick:async()=>{await run('restore');setNotice('微信已恢复到桌面。');},disabled:state.working||!state.recoverable},'恢复微信到桌面'),h(Button,{primary:true,onClick:hide,disabled:state.working||state.hidden||!state.ready},'隐藏微信至离屏'))):null);
  }
  return {WechatWindowTrigger,useWechatWindow};
}
