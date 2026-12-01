import { chatGlyph } from './chat-message.mjs';

export function createChatComposer({ React, h, request, api, Icon }) {
  const {useRef, useState, useEffect, useLayoutEffect} = React;
  function glyph(name) {
    const paths = { plus:'M12 5v14M5 12h14', mic:'M9 10V7a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0v-2M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3', chevron:'m7 10 5 5 5-5', send:'M12 19V5m-6 6 6-6 6 6', check:'m5 12 4 4L19 6', close:'m7 7 10 10M17 7 7 17' };
    return h('svg',{viewBox:'0 0 24 24',width:20,height:20,fill:'none',stroke:'currentColor',strokeWidth:1.8,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},h('path',{d:paths[name]}));
  }
  const label = p => p.id==='freellmapi-gateway'?'云端自动择优':/^our-free-model-/i.test(p.id)?p.name.replace(/^Our Free Model\s*[·-]\s*/i,''):p.name;
  const modeIcons = { chat: 'message', search: 'globe', research: 'compass' };
  return function ChatComposer({isActive, busy, draft, setDraft, attachments, remove, providers, model, setModel, mode, modes, setMode, input, onSubmit, pick, openLibrary, openTool, upload, feedback, generating, stopping, stop}) {
    const add=useRef(null), choose=useRef(null), toolTrigger=useRef(null), menu=useRef(null), form=useRef(null), dictating=useRef(false), dragDepth=useRef(0);
    const [open,setOpen]=useState(''), [drag,setDrag]=useState(false), [starting,setStarting]=useState(false);
    const current=providers.find(p=>p.id===model);
    const guest=providers.find(p=>p.anonymous);
    const web=mode!=='chat';
    const blocked=web&&(!current?.research||attachments.length>0);
    const available=providers.filter(p=>!web||p.research);
    const groups=[
      {name:'免密钥', items:available.filter(p=>p.anonymous)},
      {name:'已配置的在线模型', label:'在线 API', items:available.filter(p=>!p.anonymous&&p.source==='online')},
      {name:'本地模型', items:available.filter(p=>p.source==='local')},
      {name:'普通聊天可用', items:providers.filter(p=>web&&!p.research), unavailable:true},
    ];
    function close(focus) {setOpen(''); if(focus)(open==='models'?choose:open==='tools'?toolTrigger:add).current?.focus();}
    useEffect(()=>{if(!isActive || busy)setOpen('');},[isActive,busy]);
    useLayoutEffect(()=>{
      if(!open)return;
      const el=menu.current, anchor=(open==='models'?choose:open==='tools'?toolTrigger:add).current;
      function position() {
        const rect=anchor.getBoundingClientRect(), bounds=form.current.closest('.lc-body').getBoundingClientRect();
        const width=Math.min(open==='models'?350:218, bounds.width-16, innerWidth-16);
        const start=open==='models'?rect.right-width:rect.left;
        const above=rect.top-12, below=innerHeight-rect.bottom-12;
        const up=above>=Math.min(el.scrollHeight+2,370)||above>below;
        Object.assign(el.style,{width:width+'px',left:Math.max(bounds.left+6,Math.min(start,bounds.right-width-6))+'px',
          maxHeight:Math.max(90,Math.min(370,up?above:below))+'px',top:up?'auto':rect.bottom+5+'px',bottom:up?(innerHeight-rect.top+5)+'px':'auto'});
      }
      el.showPopover();position();
      (el.querySelector('[aria-checked=true]:not(:disabled)') || el.querySelector('button:not(:disabled)'))?.focus({preventScroll:true});
      const outside=e=>{if(!el.contains(e.target)&&!anchor.contains(e.target))setOpen('');};
      const escape=e=>{if(e.key==='Escape'){e.preventDefault();close(true);}};
      document.addEventListener('pointerdown',outside,true);document.addEventListener('keydown',escape);
      window.addEventListener('resize',position);
      return ()=>{el.hidePopover();document.removeEventListener('pointerdown',outside,true);document.removeEventListener('keydown',escape);window.removeEventListener('resize',position);};
    },[open]);
    async function voice() {
      if(busy||dictating.current)return;
      setOpen('');input.current?.focus();dictating.current=true;setStarting(true);
      try {await request('/local/chats/voice-input','POST',{});}
      catch(e){feedback(e.message || '请点击输入框，再按 Windows + H 开始语音输入。');}
      finally {dictating.current=false;setStarting(false);}
    }
    function keyMenu(e) {
      const items=Array.from(menu.current.querySelectorAll('button:not([disabled])'));
      const i=items.indexOf(document.activeElement);
      if(e.key==='Tab'){close(true);return;}
      if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){
        e.preventDefault();
        const next=e.key==='Home'?0:e.key==='End'?items.length-1:(i+(e.key==='ArrowUp'?-1:1)+items.length)%items.length;
        items[next]?.focus();
      }
    }
    const iconButton=(title,click,child,props={})=>h('button',{type:'button',className:'lc-toolicon','aria-label':title,title,onClick:click,disabled:busy,...props},child);
    const action=(name,title,handler)=>h('button',{type:'button',role:'menuitem',onClick:()=>{setOpen('');handler();}},h(Icon,{name,size:18}),h('span',null,title));
    const accepts=e=>!busy&&!web&&e.dataTransfer.types.includes('Files');
    const attachmentHint='附件请在普通聊天中使用。';
    return h('form',{ref:form,className:'lc-form','data-drag':drag,onSubmit:e=>{e.preventDefault();onSubmit();},
      onDragEnter:e=>{if(accepts(e)){e.preventDefault();dragDepth.current++;setDrag(true);}},
      onDragOver:e=>{if(accepts(e)){e.preventDefault();e.dataTransfer.dropEffect='copy';}},
      onDragLeave:e=>{if(accepts(e)&&--dragDepth.current<=0){dragDepth.current=0;setDrag(false);}},
      onDrop:e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault();setDrag(false);dragDepth.current=0;if(accepts(e))upload(e.dataTransfer.files);},
      onPaste:e=>{
        const files=Array.from(e.clipboardData.files);
        if(busy || !files.length)return;
        e.preventDefault();
        if(web){feedback(attachmentHint);return;}
        upload(files.map(file => file.name && /\.[a-z0-9]+$/i.test(file.name) ? file :
          new File([file], '粘贴图片-' + Date.now() + '.' + (file.type.split('/')[1] || 'png'), {type:file.type})));
      }},
      h('div',{role:'radiogroup','aria-label':'聊天模式',className:'lc-mode-picker'},
        Object.entries(modes).map(([id,title])=>h('label',{key:id,className:'lc-mode-choice'},
          h('input',{type:'radio',name:'lc-chat-mode',value:id,checked:mode===id,disabled:busy,
            onChange:()=>{setOpen('');setMode(id);}}),
          h('span',null,chatGlyph(h,modeIcons[id],15),title)))),
      attachments.length?h('div',{className:'lc-chips'},attachments.map(f=>h('span',{className:'lc-attachment',key:f.id,'data-image':Boolean(f.thumbnail)},
        f.thumbnail?h('img',{src:f.thumbnail,alt:f.name}):h(Icon,{name:'book',size:17}),
        h('span',{title:f.name},f.name),iconButton('移除 '+f.name,()=>remove(f.id),glyph('close'))))):null,
      h('textarea',{ref:input,rows:2,value:draft,maxLength:16000,disabled:busy,placeholder:drag?'松开以添加文件':mode==='research'?'输入研究问题，可加上时间范围':web?'输入要联网查询的问题':'给 LumaFlow 发消息','aria-label':'聊天消息',
        onChange:e=>setDraft(e.target.value),onKeyDown:e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing&&e.keyCode!==229){e.preventDefault();if(!e.repeat)onSubmit();}}}),
      web||current?.anonymous?h('div',{className:'lc-mode-hint'},web&&!current?.research
        ?h(React.Fragment,null,'请选择支持联网的模型。',guest
          ?h('button',{type:'button',className:'lc-back',onClick:()=>{setModel(guest.id);input.current?.focus();},disabled:busy},'使用免密钥 Qwen')
          :h('button',{type:'button',className:'lc-back',onClick:()=>api.openSettings('plan'),disabled:busy},'打开模型设置'))
        :web&&attachments.length?attachmentHint+' 请移除附件。'
        :current.anonymous?(web?'仅检索本轮问题，由 Qwen 根据公开来源作答。':attachments.length?'附件会在本机提取文字，再发送给 Inferway。':'发送本轮问题及所选附件的文字给 Inferway。')
        :'仅将本轮问题发送给 OpenAI。'):null,
      h('div',{className:'lc-tools'},
        iconButton('添加附件',()=>setOpen(open==='add'?'':'add'),glyph('plus'),{ref:add,disabled:busy||web,title:web?attachmentHint:'添加附件','aria-haspopup':'menu','aria-expanded':open==='add'}),
        h('button',{type:'button',className:'lc-tool-switch',ref:toolTrigger,disabled:busy,'aria-haspopup':'menu','aria-expanded':open==='tools',
          onClick:()=>setOpen(open==='tools'?'':'tools')},'工具',glyph('chevron')),
        h('button',{type:'button',className:'lc-model-trigger',ref:choose,disabled:busy,title:current?current.name+' / '+current.model:'选择聊天模型','aria-label':'选择聊天模型','aria-haspopup':'menu','aria-expanded':open==='models',
          onClick:()=>setOpen(open==='models'?'':'models')},h('span',null,current?label(current):'选择模型'),glyph('chevron')),
        iconButton('语音输入 · Windows 在线语音识别',voice,glyph('mic'),{disabled:busy||starting,'aria-busy':starting}),
        generating ? h('button',{type:'button',className:'lc-send lc-stop',disabled:stopping,title:'停止生成','aria-label':'停止生成',onClick:stop},chatGlyph(h,'stop',18)) :
          h('button',{type:'submit',className:'lc-send',disabled:busy||!current||blocked||(!draft.trim()&&!attachments.length),title:'发送','aria-label':'发送'},glyph('send'))),
      open?h('div',{key:open,ref:menu,popover:'manual',role:'menu','aria-label':open==='add'?'添加附件':open==='tools'?'聊天工具':'聊天模型',className:'lc-composer-menu',onKeyDown:keyMenu},
        open==='add'?h(React.Fragment,null,action('upload','从电脑上传',pick),action('archive','从文件库选择',openLibrary)):
        open==='tools'?h(React.Fragment,null,action('book','表格核算',()=>openTool({kind:'office'})),action('settings','编程工具',()=>openTool({kind:'code'}))):
        h(React.Fragment,null,groups.filter(group=>group.items.length).map(group=>
          h('div',{key:group.name,role:'group','aria-label':group.label||group.name,className:'lc-model-group'},
            h('p',null,group.name),
            group.items.map(p=>h('button',{key:p.id,type:'button',role:'menuitemradio','aria-checked':p.id===model,disabled:group.unavailable,
              title:group.unavailable?'切回普通聊天后可选择':p.model,
              onClick:()=>{setModel(p.id);setOpen('');input.current?.focus();}},
              h('span',{className:'lc-model-info'},h('strong',null,label(p)),
                h('small',null,[p.anonymous?'Inferway':'',p.vision?'支持图片':'文档及图片文字',p.research?'联网搜索、深度研究':''].filter(Boolean).join(' · '))),
              p.id===model?glyph('check'):null)))),
          action('settings','管理模型与 API',()=>api.openSettings('plan')))):null);
  };
}
