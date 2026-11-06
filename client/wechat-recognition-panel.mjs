export function contactPreviewRows(value) {
  if(!Array.isArray(value))throw Error('最近聊天识别结果无效，上次列表已保留，请重试。');
  const seen=new Set();
  return value.slice(0,60).filter(row=>{
    const r=row?.rect,title=typeof row?.title==='string'?row.title.trim():'';
    if(!title||title.length>120||seen.has(title)||!r||!['x','y','width','height'].every(key=>Number.isFinite(r[key]))||r.x<0||r.y<0||r.width<=0||r.height<=0||r.x+r.width>1.001||r.y+r.height>1.001)return false;
    seen.add(title);return true;
  }).map(row=>({...row,title:row.title.trim(),type:['private','group'].includes(row.type)?row.type:'unknown'}));
}
export function createWechatRecognition(ui) {
  const {React,h,request,api,Button,Modal,Icon}=ui;
  const regionNames={contacts:'最近聊天列表',header:'聊天标题',messages:'聊天消息',composer:'输入区'};
  const colors={contacts:'#286044',header:'#8058a6',messages:'#397eaf',composer:'#ac701b'};
  function RecognitionDialog({onClose}) {
    const [frame,setFrame]=React.useState(null),[regions,setRegions]=React.useState(null),[selected,setSelected]=React.useState('contacts'),[busy,setBusy]=React.useState(false),[error,setError]=React.useState(''),[notice,setNotice]=React.useState('');
    const drag=React.useRef(null),locked=React.useRef(false),mounted=React.useRef(true);
    React.useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
    async function action(fn){if(locked.current)return;locked.current=true;setBusy(true);setError('');try{if((await api.getState()).isRunning)throw Error('请先停止托管，再设置识别区。');await fn();}catch(e){if(mounted.current)setError(e.message);}finally{locked.current=false;if(mounted.current)setBusy(false);}}
    const connect=()=>action(async()=>{const next=await request('/local/wechat/frame','POST',{});if(mounted.current){setFrame(next);setRegions(next.regions);setNotice('已读取微信画面。选择一个区域，再在画面上拖动框选；保存后生效。');}});
    const save=()=>action(async()=>{await request('/local/wechat/recognition','PUT',{window:frame.window,regions,chats:[]});if(mounted.current)setNotice('微信连接与识别区已保存。下次启动托管时使用。');});
    const point=event=>{const r=event.currentTarget.getBoundingClientRect();return{x:Math.max(0,Math.min(1,(event.clientX-r.left)/r.width)),y:Math.max(0,Math.min(1,(event.clientY-r.top)/r.height))};};
    const active=regions?.[selected];
    return h(Modal,{title:'连接微信与识别区',className:'lf-recognition-dialog wide',busy,onClose},
      h('p',{className:'lf-footnote'},'打开微信并保持非最小化，连接后核对左侧聊天列表、标题、消息和输入区。'),
      h('div',{className:'lf-actions'},h(Button,{primary:true,onClick:connect,disabled:busy},frame?'重新识别微信':'连接微信并识别'),frame?h('span',{className:'lf-pill'},frame.window.width+' × '+frame.window.height):null),
      error?h('p',{className:'lf-error',role:'alert'},error):null,notice?h('p',{className:'lf-notice',role:'status'},notice):null,
      frame?h(React.Fragment,null,h('div',{className:'lf-region-tabs',role:'group','aria-label':'选择识别区域'},Object.entries(regionNames).map(([key,label])=>h(Button,{key,'aria-pressed':selected===key,onClick:()=>setSelected(key)},h('i',{style:{background:colors[key]}}),label))),
        h('div',{className:'lf-recognition-preview'},h('div',{className:'lf-recognition-image'},h('img',{src:frame.image,alt:'已连接的微信画面'}),h('div',{className:'lf-region-layer','aria-label':'在微信画面上拖动框选',onPointerDown:event=>{if(busy)return;drag.current=point(event);event.currentTarget.setPointerCapture(event.pointerId);},onPointerMove:event=>{if(!drag.current)return;const end=point(event),start=drag.current;setRegions(current=>({...current,[selected]:{x:Math.min(start.x,end.x),y:Math.min(start.y,end.y),width:Math.max(.001,Math.abs(end.x-start.x)),height:Math.max(.001,Math.abs(end.y-start.y))}}));},onPointerUp:()=>{drag.current=null;},onPointerCancel:()=>{drag.current=null;}},Object.entries(regions).map(([key,r])=>h('div',{key,className:'lf-region-box '+(selected===key?'selected':''),style:{left:r.x*100+'%',top:r.y*100+'%',width:r.width*100+'%',height:r.height*100+'%',borderColor:colors[key],color:colors[key]}},h('span',null,regionNames[key])))))),
        h('div',{className:'lf-region-numbers'},['x','y','width','height'].map(key=>h('label',{key},({x:'左侧',y:'顶部',width:'宽度',height:'高度'})[key],h('input',{type:'number',step:.001,min:0,max:1,value:Math.round(active[key]*1000)/1000,'aria-label':regionNames[selected]+key,onChange:event=>setRegions(current=>({...current,[selected]:{...current[selected],[key]:Number(event.target.value)}}))}))))):h('div',{className:'lf-recognition-empty'},h(Icon,{name:'book',size:32}),'连接后在这里核对微信识别区。'),
      h('div',{className:'lf-modal-actions'},h(Button,{dismiss:true,onClick:onClose,disabled:busy},'关闭'),h(Button,{primary:true,onClick:save,disabled:busy||!frame},'保存识别区')));
  }
  function RecognitionTrigger(){const [open,setOpen]=React.useState(false);return h(React.Fragment,null,h(Button,{'aria-label':'连接与识别区',title:'连接与识别区',onClick:()=>setOpen(true)},h(Icon,{name:'scan',size:17}),'连接与识别区'),open?h(RecognitionDialog,{onClose:()=>setOpen(false)}):null);}
  function ContactsPicker({onClose,onAdded}) {
    const [frame,setFrame]=React.useState(null),[rows,setRows]=React.useState([]),[selected,setSelected]=React.useState(new Map());
    const [manual,setManual]=React.useState(''),[kind,setKind]=React.useState('private'),[query,setQuery]=React.useState('');
    const [phase,setPhase]=React.useState('idle'),[error,setError]=React.useState(''),[warning,setWarning]=React.useState('');
    const generation=React.useRef(0),mounted=React.useRef(true),reading=React.useRef(false),saving=React.useRef(false);
    const jobs=React.useRef(new Set()),watchdog=React.useRef(null),typeOverrides=React.useRef(new Map()),pane=React.useRef(null),list=React.useRef(null);
    const current=run=>mounted.current&&run===generation.current;
    const withTypes=value=>contactPreviewRows(value).map(row=>({...row,type:typeOverrides.current.get(row.title)||row.type}));
    const cancelJobs=()=>{
      for(const id of jobs.current)void request('/local/wechat/contacts/cancel','POST',{request_id:id}).catch(()=>{});
      jobs.current.clear();
    };
    function stopRead(announce=true){
      generation.current++;reading.current=false;clearTimeout(watchdog.current);cancelJobs();
      if(mounted.current){setPhase('idle');if(announce)setWarning('已停止读取，画面和已选好友已保留，可手动确认。');}
    }
    React.useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;generation.current++;clearTimeout(watchdog.current);cancelJobs();};},[]);
    React.useEffect(()=>{if(pane.current)pane.current.scrollTop=0;if(list.current)list.current.scrollTop=0;},[frame?.frame_id]);
    async function read(route,body){const id=crypto.randomUUID();jobs.current.add(id);try{return await request(route,'POST',body,{requestId:id});}finally{jobs.current.delete(id);}}
    function timeout(run,ms){clearTimeout(watchdog.current);watchdog.current=setTimeout(()=>{if(!current(run))return;stopRead(false);setError('读取超时，已有画面和选择已保留。可以重试或手动添加。');},ms);}
    async function classify(next,run,localRows){
      try{
        const result=await read('/local/wechat/contacts/recognize',{frame_id:next.frame_id});
        if(!current(run))return;
        const recognized=withTypes(result?.rows);
        if(recognized.length||!localRows.length)setRows(recognized);
        if(result.warning)setWarning(result.warning);
      }catch(e){if(current(run))setWarning('会话类型暂未确认，可直接在名单中选择好友或群聊。');}
      finally{if(current(run)){clearTimeout(watchdog.current);setPhase('idle');}}
    }
    async function refresh(direction){
      if(reading.current||saving.current)return;
      stopRead(false);const run=++generation.current;reading.current=true;setPhase('capturing');setError('');setWarning('');timeout(run,35000);
      try{
        if((await api.getState()).isRunning)throw Error('请先停止托管，再选择最近聊天。');
        if(!current(run))return;
        const next=await read(direction?'/local/wechat/contacts/scroll':'/local/wechat/frame',direction?{direction}:{});
        if(!current(run))return;
        if(!next||typeof next.contacts_image!=='string'||!next.contacts_image.startsWith('data:image/')||next.contacts_image.length>12*1024*1024)throw Error('微信画面暂不可读，已有列表已保留，请重试。');
        const picture=new Image();picture.src=next.contacts_image;await picture.decode();if(!current(run))return;
        const localRows=withTypes(next.rows||[]);
        setFrame(next);setRows(localRows);reading.current=false;setPhase('classifying');timeout(run,9000);
        void classify(next,run,localRows);
      }catch(e){if(current(run)){clearTimeout(watchdog.current);setError(e.message||'读取未完成，请重试。');setPhase('idle');}}
      finally{if(current(run))reading.current=false;}
    }
    function toggle(row){
      if(saving.current)return;
      if(!['private','group'].includes(row.type)){setError('请先确认这条会话是好友还是群聊，再勾选。');return;}
      setError('');setSelected(value=>{const next=new Map(value);next.has(row.title)?next.delete(row.title):next.set(row.title,{title:row.title,type:row.type});return next;});
    }
    function changeType(title,type){
      typeOverrides.current.set(title,type);setError('');setRows(value=>value.map(row=>row.title===title?{...row,type}:row));
      setSelected(value=>{const next=new Map(value);if(next.has(title)){if(type==='unknown')next.delete(title);else next.set(title,{...next.get(title),type});}return next;});
    }
    function addManual(){const title=manual.trim();if(!title||saving.current)return;setSelected(value=>new Map(value).set(title,{title,type:kind,manual:true}));setManual('');setError('');}
    function close(){if(saving.current)return;stopRead(false);onClose();}
    async function commit(){
      if(saving.current||!selected.size)return;stopRead(false);saving.current=true;setPhase('saving');setError('');
      try{if((await api.getState()).isRunning)throw Error('请先停止托管，再修改名单。');await request('/local/wechat/contacts/commit','POST',{contacts:[...selected.values()].map(({title,type})=>({title,type}))});onAdded?.();onClose();}
      catch(e){if(mounted.current)setError(e.message);}
      finally{saving.current=false;if(mounted.current)setPhase('idle');}
    }
    const capturing=phase==='capturing',detecting=phase==='classifying',committing=phase==='saving';
    const filtered=rows.filter(row=>row.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
    const status=capturing?'正在读取微信画面，已有名单仍可选择。':detecting?'正在补充会话类型，可先手动确认和选择。':frame?'本页 '+rows.length+' 位 · 选择会跨页保留':'连接微信后读取最近聊天，也可以直接手动输入。';
    return h(Modal,{title:'添加托管好友',className:'lf-contacts-picker wide',busy:committing,onClose:close},
      h('p',{className:'lf-contact-intro'},'从微信画面或名单中选择好友，核对名称与会话类型后加入托管。'),
      h('div',{className:'lf-contact-manual'},h('input',{value:manual,maxLength:120,disabled:committing,placeholder:'手动输入完整微信备注或昵称','aria-label':'手动输入微信备注或昵称',onChange:event=>setManual(event.target.value),onKeyDown:event=>{if(event.key==='Enter'){event.preventDefault();addManual();}}}),h('select',{'aria-label':'手动会话类型',value:kind,disabled:committing,onChange:event=>setKind(event.target.value)},h('option',{value:'private'},'私聊好友'),h('option',{value:'group'},'群聊（仅 @ 回复）')),h(Button,{onClick:addManual,disabled:committing||!manual.trim()},'加入待选')),
      h('div',{className:'lf-contact-toolbar'},h('div',{className:'lf-actions'},h(Button,{primary:true,onClick:()=>refresh(),disabled:capturing||committing},h(Icon,{name:'refresh',size:15}),frame?'刷新最近聊天':'连接并读取最近聊天'),h(Button,{onClick:()=>refresh('up'),disabled:capturing||committing||!frame},'向上滚动'),h(Button,{onClick:()=>refresh('down'),disabled:capturing||committing||!frame},'向下滚动'))),
      h('div',{className:'lf-contact-status',role:'status','aria-live':'polite','data-phase':phase},(capturing||detecting)?h('span',{className:'lf-spinner','aria-hidden':true}):h('i',{'aria-hidden':true}),h('span',null,status),(capturing||detecting)?h(Button,{onClick:()=>stopRead(),'aria-label':capturing?'停止读取':'停止类型识别'},'停止识别'):null),
      error?h('div',{className:'lf-contact-message lf-error',role:'alert'},error):warning?h('div',{className:'lf-contact-message lf-notice',role:'note'},warning):null,
      h('div',{className:'lf-contact-browser'},
        h('section',{className:'lf-contact-preview-panel','aria-label':'微信画面预览'},h('div',{className:'lf-contact-pane-heading'},h('h3',null,'微信画面'),h('span',null,'滚轮查看画面，上下按钮切换列表')),
          h('div',{className:'lf-recent-scroll',ref:pane},h('div',{className:'lf-recent-image','aria-label':'最近聊天画面，滚轮可翻动'},frame?h(React.Fragment,null,h('img',{src:frame.contacts_image,alt:'微信最近聊天列表'}),rows.map(row=>h('button',{type:'button',key:row.title,disabled:committing,'aria-label':'选择 '+row.title,'aria-pressed':selected.has(row.title),className:'lf-contact-hit '+(selected.has(row.title)?'selected':''),style:{left:row.rect.x*100+'%',top:row.rect.y*100+'%',width:row.rect.width*100+'%',height:row.rect.height*100+'%'},onClick:()=>toggle(row)},h('span',null,selected.has(row.title)?'✓':'＋')))):h('div',{className:'lf-contact-empty'},h(Icon,{name:'scan',size:34}),h('strong',null,capturing?'正在读取微信画面…':'等待连接微信'),h('span',null,'打开微信主窗口后，点击上方连接按钮。'))))),
        h('section',{className:'lf-contact-list-panel','aria-label':'可选会话名单'},h('div',{className:'lf-contact-pane-heading'},h('h3',null,'本页可选会话'),h('span',null,rows.filter(row=>row.type==='unknown').length+' 位待确认类型')),
          h('input',{className:'lf-contact-search',type:'search',value:query,placeholder:'搜索本页会话','aria-label':'搜索本页会话',onChange:event=>setQuery(event.target.value)}),
          h('div',{className:'lf-contact-rows',ref:list},filtered.length?filtered.map(row=>h('div',{key:row.title,className:'lf-contact-row '+(selected.has(row.title)?'selected':'')},h('label',null,h('input',{type:'checkbox',checked:selected.has(row.title),onChange:()=>toggle(row),disabled:committing}),h('span',null,row.title)),h('select',{'aria-label':row.title+'会话类型',value:row.type,disabled:committing,onChange:event=>changeType(row.title,event.target.value)},h('option',{value:'unknown'},'待确认'),h('option',{value:'private'},'私聊好友'),h('option',{value:'group'},'群聊')))):h('div',{className:'lf-contact-empty'},h(Icon,{name:'chat',size:30}),h('strong',null,query?'没有匹配的会话':frame?'本页暂无完整名称':'尚未读取会话'),h('span',null,query?'尝试其他关键词。':'可以读取微信列表，或在上方手动添加。'))))),
      h('div',{className:'lf-modal-actions'},h('div',{className:'lf-contact-selection'},h('strong',null,'已选 '+selected.size+' 位'),h(Button,{onClick:()=>setSelected(new Map()),disabled:committing||!selected.size},'清空选择'),selected.size?h('div',null,[...selected.values()].map(row=>h('button',{type:'button',key:row.title,disabled:committing,onClick:()=>toggle(row),'aria-label':'移除 '+row.title},row.title+(row.type==='group'?' · 群':'')+' ×'))):null),h('span',{className:'lf-footnote'},'确认后加入名单，不会发送消息。'),h(Button,{dismiss:true,onClick:close,disabled:committing},'稍后添加'),h(Button,{primary:true,onClick:commit,disabled:committing||!selected.size},committing?'正在保存…':'确认加入托管')));
  }
  return {RecognitionTrigger,RecognitionDialog,ContactsPicker};
}
