import { createChatComposer } from './chat-composer.mjs';
const chats = '/local/chats';
const library = chats + '/library';
const accepted = '.txt,.md,.markdown,.csv,.json,.docx,.xlsx,.pptx,.pdf,.rtf,.png,.jpg,.jpeg,.webp,.gif';
function dataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('无法读取 ' + file.name));
    reader.readAsDataURL(file);
  });
}
async function thumbnail(file) {
  if (!/\.(png|jpe?g|webp|gif)$/i.test(file.name)) return '';
  try {
    const bitmap = await createImageBitmap(file, { resizeWidth: 80, resizeQuality: 'medium' });
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const scale = Math.min(64 / bitmap.width, 64 / bitmap.height);
    const w = bitmap.width * scale, h = bitmap.height * scale;
    canvas.getContext('2d').drawImage(bitmap, (64-w)/2, (64-h)/2, w, h);
    bitmap.close();
    return canvas.toDataURL('image/png');
  } catch { return ''; }
}

export function createAssistantChat({ React, h, request, Icon, api }) {
  const ChatComposer = createChatComposer({ React, h, request, Icon, api });
  const { useState, useRef, useEffect } = React;
  const button = (label, action, props = {}) => h('button', { type:'button', onClick:action, ...props }, label);
  const icon = name => h(Icon, { name, size:17 });
  return function AssistantChat({ isActive = true }) {
    const [rows, setRows] = useState([]), [chat, setChat] = useState(null);
    const [query, setQuery] = useState(''), [draft, setDraft] = useState('');
    const [models, setModels] = useState([]), [model, setModel] = useState('');
    const [files, setFiles] = useState([]), [attached, setAttached] = useState([]);
    const [agents, setAgents] = useState([]), [agent, setAgent] = useState('');
    const [view, setView] = useState('chat'), [fileQuery, setFileQuery] = useState(''), [kind, setKind] = useState('all');
    const [preview, setPreview] = useState(null), [description, setDescription] = useState('');
    const [phase, setPhase] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState('');
    const [drawer, setDrawer] = useState(false);
    const lock = useRef(false), drafts = useRef(new Map()), defaultModel = useRef('');
    const stream = useRef(null), picker = useRef(null), input = useRef(null);
    const busy = Boolean(phase);
    async function run(label, action) {
      if (lock.current) return;
      lock.current = true; setPhase(label); setError(''); setNotice('');
      try { await action(); } catch (e) { setError(e.message); }
      finally { lock.current = false; setPhase(''); }
    }
    async function refreshFiles() {
      const data = await request(library);
      setFiles(data.files); setAgents(data.agents);
      setAgent(previous => data.agents.some(a => String(a.id) === previous) ? previous : String(data.defaultAgentId || data.agents[0]?.id || ''));
    }
    useEffect(() => {
      if (!isActive) return;
      let active = true;
      Promise.all([request(chats),request(chats+'/models'),request(library)]).then(([history, config, shelf]) => {
        if (!active) return;
        setRows(history.chats); setModels(config.providers); defaultModel.current = config.selected;
        setModel(previous => previous || config.selected);
        setFiles(shelf.files); setAgents(shelf.agents);
        setAgent(previous => shelf.agents.some(a => String(a.id) === previous) ? previous : String(shelf.defaultAgentId || shelf.agents[0]?.id || ''));
      }).catch(e => { if(active) setError(e.message); });
      return () => { active = false; };
    }, [isActive]);
    useEffect(() => { if (isActive && stream.current) stream.current.scrollTop = stream.current.scrollHeight; }, [chat?.id,chat?.messages.length,view,isActive]);
    function switchView(next) { setView(next); setPreview(null); setDrawer(false); setNotice(''); setError(''); }
    function select(id) {
      return run('读取对话…', async () => {
        drafts.current.set(chat?.id || '', { draft, attached, model });
        const next = id ? (await request(chats+'/'+id)).chat : null;
        const saved = id ? drafts.current.get(id) : null;
        setChat(next); setDraft(saved?.draft || ''); setAttached(saved?.attached || []);
        setModel(saved?.model || next?.providerId || defaultModel.current); switchView('chat');
      });
    }
    function addAttachment(file) {
      setAttached(values => values.some(v => v.id === file.id) ? values : [...values,file].slice(0,4));
    }
    function upload(list) {
      const incoming = Array.from(list);
      if (!incoming.length) return;
      return run('正在读取文件…', async () => {
        let count = 0;
        const problems = [], selected = [...attached];
        for (const file of incoming) {
          try {
            const image = /\.(png|jpe?g|gif|webp)$/i.test(file.name);
            if (file.size > (image ? 8 : 30)*1024*1024) throw new Error('超过大小限制');
            const content = await dataUrl(file);
            const result = await request(library,'POST',{ name:file.name, base64:content.slice(content.indexOf(',')+1), thumbnail:await thumbnail(file) });
            count++;
            if (view === 'chat' && selected.length < 4 && !selected.some(f => f.id === result.file.id)) selected.push(result.file);
          } catch(e) { problems.push(file.name+' · '+e.message); }
        }
        setAttached(selected); await refreshFiles();
        if (count) setNotice('已保存到文件库，共 '+count+' 份。'+(view==='chat' && attached.length+count>4 ? '每条消息最多引用 4 份。' : ''));
        if (problems.length) setError(problems.join('\n'));
      });
    }
    function showPreview(file,page=1) {
      return run('读取预览…',async () => {
        const data = await request(library+'/'+file.id+'/preview?page='+page);
        if(preview?.file.id !== file.id) setDescription('');
        setPreview({file,...data}); setView('library'); setDrawer(false);
      });
    }
    function promote(file) {
      return run('正在加入知识库…',async () => {
        const result = await request(library+'/'+file.id+'/knowledge','POST',{agentId:Number(agent),description});
        setFiles(values=>values.map(f=>f.id===file.id?result.file:f));
        setPreview(current => current ? {...current,file:result.file} : null);
        setNotice('已加入「'+agents.find(a=>String(a.id)===agent)?.name+'」的知识库。');
      });
    }
    function submit(retryId) {
      if ((!draft.trim() && !attached.length && !retryId) || !models.some(p=>p.id===model)) return;
      return run('保存中…',async () => {
        const target = chat || (await request(chats,'POST',{})).chat;
        setChat(target);
        let messageId = retryId;
        if (!messageId) {
          const result = await request(chats+'/'+target.id+'/messages','POST',{text:draft.trim() || '请读取并概括附件。',attachmentIds:attached.map(f=>f.id),providerId:model});
          setChat(result.chat); messageId=result.message.id; setDraft(''); setAttached([]); drafts.current.delete(target.id);
        }
        setPhase('正在回复…');
        try { const result=await request(chats+'/'+target.id+'/generate','POST',{messageId,providerId:model}); setChat(result.chat); }
        finally { setRows((await request(chats)).chats); }
      });
    }
    const messages=chat?.messages || [], last=messages.at(-1), selectedModel=models.find(p=>p.id===model);
    const libraryOpen=view==='library';
    const visibleFiles=files.filter(f=>(kind==='all'||f.kind===kind)&&f.name.toLowerCase().includes(fileQuery.trim().toLowerCase()));
    const status=h(React.Fragment,null,phase||notice?h('p',{className:'lc-status',role:'status'},phase||notice):null,error?h('p',{className:'lc-error',role:'alert'},error):null);
    const uploadButton=button([icon('upload'),'上传文件'],()=>picker.current.click(),{className:'lc-action',disabled:busy});
    const compose=h(ChatComposer,{isActive,busy,draft,setDraft,attachments:attached,remove:id=>setAttached(values=>values.filter(f=>f.id!==id)),
      providers:models,model,setModel,input,onSubmit:()=>submit(),pick:()=>picker.current.click(),openLibrary:()=>switchView('library'),upload,feedback:setError});
    function libraryBody() {
      if(preview) {
        const file=preview.file, included=file.imported.includes(Number(agent));
        return h('div',{className:'lc-library'},button('‹ 全部文件',()=>{setPreview(null);setNotice('');setError('');},{className:'lc-back',disabled:busy}),
          h('h2',null,file.name),
          preview.image?h('img',{className:'lc-preview-image',src:preview.image,alt:file.name}):h('pre',{className:'lc-preview-text'},preview.text || '原件已保存，没有可读取的文字。'),
          preview.pages>1?h('div',{className:'lc-controls'},button('上一页',()=>showPreview(file,preview.page-1),{disabled:busy||preview.page<=1}),h('span',null,preview.page+' / '+preview.pages),button('下一页',()=>showPreview(file,preview.page+1),{disabled:busy||preview.page>=preview.pages})):null,
          file.kind==='image'?h('label',{className:'lc-caption'},'图片说明',h('input',{value:description,placeholder:'可选，用于知识库检索',maxLength:2000,onChange:e=>setDescription(e.target.value)})):null,
          h('div',{className:'lc-controls'},button('用于聊天',()=>{addAttachment(file);switchView('chat');},{disabled:busy||(!attached.some(f=>f.id===file.id)&&attached.length>=4)}),
            h('select',{'aria-label':'目标知识库',value:agent,disabled:busy,onChange:e=>setAgent(e.target.value)},agents.map(a=>h('option',{key:a.id,value:String(a.id)},a.name))),
            button(included?'已加入知识库':'加入知识库',()=>promote(file),{className:'lc-primary',disabled:busy||included||!agent})),status);
      }
      return h('div',{className:'lc-library'},h('div',{className:'lc-libtitle'},h('h2',null,'文件库'),uploadButton),
        h('div',{className:'lc-controls'},h('input',{type:'search',value:fileQuery,placeholder:'搜索文件名','aria-label':'搜索文件名',onChange:e=>setFileQuery(e.target.value)}),
          h('select',{'aria-label':'文件类型',value:kind,onChange:e=>setKind(e.target.value)},[['all','全部类型'],['document','文档'],['image','图片']].map(([value,label])=>h('option',{key:value,value},label)))),
        status,visibleFiles.length?h('ul',{className:'lc-filelist'},visibleFiles.map(file=>h('li',{key:file.id},button([
          file.thumbnail?h('img',{key:'thumb',src:file.thumbnail,alt:'',loading:'lazy'}):h('span',{key:'type',className:'lc-filetype'},file.extension.toUpperCase()),
          h('span',{key:'name',className:'lc-filename'},h('strong',null,file.name),h('small',null,Math.max(1,Math.ceil(file.size/1024))+' KB'+(file.imported.length?' · 已加入知识库':''))),
          h('span',{key:'open',className:'lc-open'},'预览')],()=>showPreview(file),{disabled:busy})))):h('p',{className:'lc-muted'},files.length?'没有匹配的文件。':'上传后，可以在这里预览文件、用于聊天，或加入知识库。'));
    }
    return h('div',{className:'lc-app','data-open':drawer},
      h('link',{rel:'stylesheet',href:new URL('./assistant-chat.css',import.meta.url).href}),
      h('input',{ref:picker,type:'file',multiple:true,accept:accepted,hidden:true,'aria-label':'选择上传文件',onChange:e=>{const list=Array.from(e.target.files);e.target.value='';upload(list);}}),
      h('aside',{className:'lc-rail','aria-label':'聊天侧边栏'},
        h('div',{className:'lc-brand'},icon('chat'),'LumaFlow Chat'),
        button('＋ 新聊天',()=>select(null),{className:'lc-new',disabled:busy}),
        button([icon('archive'),'Library 文件库'],()=>switchView('library'),{className:'lc-liblink','aria-current':libraryOpen?'page':undefined,disabled:busy}),
        h('label',{className:'lc-search'},icon('search'),h('input',{type:'search',placeholder:'搜索对话','aria-label':'搜索对话',value:query,onChange:e=>setQuery(e.target.value)})),
        h('h3',null,'最近对话'),h('div',{className:'lc-list'},rows.filter(r=>(r.title+' '+r.preview).toLowerCase().includes(query.trim().toLowerCase())).map(r=>button(r.title,()=>select(r.id),{key:r.id,title:r.title,'aria-current':!libraryOpen&&chat?.id===r.id?'page':undefined,disabled:busy})))),
      drawer?button('',()=>setDrawer(false),{className:'lc-shade','aria-label':'收起侧边栏'}):null,
      h('section',{className:'lc-body'},h('header',{className:'lc-bar'},button(icon('steps'),()=>setDrawer(!drawer),{className:'lc-toggle','aria-label':'聊天侧边栏','aria-expanded':drawer}),
        h('span',null,libraryOpen?'Library 文件库':chat?.title||'新聊天'),
        button(libraryOpen?'返回聊天':'文件库',()=>switchView(libraryOpen?'chat':'library'),{className:'lc-barlink',disabled:busy})),
        libraryOpen?libraryBody():h('div',{className:'lc-stage','data-empty':!messages.length},
          messages.length?h('div',{className:'lc-messages',ref:stream,role:'log','aria-label':'聊天记录'},h('div',{className:'lc-flow'},messages.map(m=>h('article',{key:m.id,className:'lc-message '+m.role},
            h('small',null,m.role==='user'?'你':'LumaFlow'+(m.model?' · '+m.model:'')),h('p',null,m.text),
            m.attachments?.length?h('div',{className:'lc-chips'},m.attachments.map(f=>button(f.name,()=>showPreview(files.find(v=>v.id===f.id)||{...f,imported:[]}),{key:f.id,disabled:busy}))):null)))):h('h2',null,'今天想聊点什么？'),
          h('div',{className:'lc-bottom'},status,!busy&&last?.role==='user'?button('重新生成回复',()=>submit(last.id),{className:'lc-back',disabled:!selectedModel}):null,compose))));
  };
}
