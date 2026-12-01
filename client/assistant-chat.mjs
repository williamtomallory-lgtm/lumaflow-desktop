import { createChatComposer } from './chat-composer.mjs';
import { chatGlyph, elapsed, renderAnswer, webSources } from './chat-message.mjs';
import { createChatToolDialog } from './chat-tools.mjs';
const chats = '/local/chats';
const modes = { chat: '普通聊天', search: '联网搜索', research: '深度研究' };
const webProgress = { preparing: '正在准备问题', waiting: '正在连接研究服务', searching: '正在搜索网页', researching: '正在查找并核对来源', writing: '正在整理结果' };
const library = chats + '/library';
const accepted = '.txt,.md,.markdown,.csv,.json,.docx,.xlsx,.pptx,.pdf,.rtf,.png,.jpg,.jpeg,.webp,.gif,.py,.js,.mjs,.ts,.html,.css';
const sourceFiles = new Set(['py','js','mjs','ts','html','css','json']);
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

const timeLabel = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });

export function createAssistantChat({ React, h, request, Icon, api, Modal, confirmAction, formatBytes }) {
  const ChatComposer = createChatComposer({ React, h, request, Icon, api });
  const ChatToolDialog = createChatToolDialog({ React, h, request, Modal });
  const { useState, useRef, useEffect, useLayoutEffect } = React;
  const button = (label, action, props = {}) => h('button', { type: 'button', onClick: action, ...props }, label);
  const icon = name => h(Icon, { name, size: 17 });
  const glyph = name => chatGlyph(h, name);
  const iconButton = (name, label, action, props) => button(glyph(name), action, { className: 'lc-icon', title: label, 'aria-label': label, ...props });

  function Activity({ job, link }) {
    const [now, setNow] = useState(Date.now());
    const [onScreen, setOnScreen] = useState(true);
    const indicator = useRef(null);
    useEffect(() => {
      const observer = new IntersectionObserver(([entry]) => setOnScreen(entry.isIntersecting));
      observer.observe(indicator.current);
      return () => observer.disconnect();
    }, []);
    useEffect(() => {
      const tick = () => { if (!document.hidden) setNow(Date.now()); };
      tick();
      const timer = setInterval(tick, 1000);
      return () => clearInterval(timer);
    }, [job.startedAt]);
    const web = job.mode === 'search' || job.mode === 'research';
    const label = web ? webProgress[job.phase] || webProgress.waiting
      : job.phase === 'writing' ? '正在生成回复' : job.phase === 'waiting' ? '正在思考' : '正在准备上下文';
    return h('div', { className: 'lc-activity', ref: indicator, 'data-visible': onScreen },
      h('div', { className: 'lc-activity-line', 'data-phase': job.phase },
        h('span', { className: 'lc-orbit', 'aria-hidden': true }, h('i'), h('i'), h('i')),
        h('strong', { role: 'status' }, label),
        h('time', { 'aria-label': '已用时 ' + elapsed(now - job.startedAt) }, elapsed(now - job.startedAt))),
      job.text ? h('div', { className: 'lc-answer lc-live' }, renderAnswer(h, job.text, { link, allowedLinks: web ? new Set() : undefined })) : null);
  }

  function Completion({ message }) {
    const timing = message.generation;
    if (!timing) return null;
    return h('details', { className: 'lc-completion' },
      h('summary', null, icon('clock'), (message.mode && message.mode !== 'chat' ? modes[message.mode] + ' · ' : '') + '用时 ' + elapsed(timing.totalMs), glyph('right')),
      h('dl', null,
        h('div', null, h('dt', null, '准备上下文'), h('dd', null, elapsed(timing.preparationMs))),
        h('div', null, h('dt', null, '模型响应'), h('dd', null, elapsed(timing.totalMs - timing.preparationMs))),
        timing.firstTextMs != null ? h('div', null, h('dt', null, '等待首段回复'), h('dd', null, elapsed(timing.firstTextMs))) : null,
        message.model ? h('div', null, h('dt', null, '模型'), h('dd', null, message.model)) : null));
  }

  function ConversationMenu({ row, busy, actions, isActive }) {
    const menu = useRef(null), trigger = useRef(null);
    const [open, setOpen] = useState(false);
    useEffect(() => {
      if (!isActive || busy) menu.current?.hidePopover();
    }, [isActive, busy]);
    function show() {
      const panel = menu.current;
      if (panel.matches(':popover-open')) { panel.hidePopover(); return; }
      const anchor = trigger.current.getBoundingClientRect();
      panel.showPopover();
      const width = panel.offsetWidth, height = panel.offsetHeight;
      panel.style.left = Math.max(8, Math.min(anchor.right - width, innerWidth - width - 8)) + 'px';
      panel.style.top = Math.max(8, anchor.bottom + height + 8 < innerHeight ? anchor.bottom + 3 : anchor.top - height - 3) + 'px';
      panel.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
    }
    return h('div', { className: 'lc-options' },
      iconButton('more', row.title + '的对话操作', show, { ref: trigger, 'aria-haspopup': 'menu', 'aria-expanded': open, disabled: busy }),
      h('div', { className: 'lc-options-actions', popover: 'auto', ref: menu, role: 'menu', 'aria-label': '对话操作',
        onToggle: event => setOpen(event.currentTarget.matches(':popover-open')),
        onKeyDown: event => {
          if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          const buttons = Array.from(menu.current.querySelectorAll('button:not(:disabled)'));
          const index = buttons.indexOf(document.activeElement);
          const step = event.key === 'ArrowDown' ? 1 : -1;
          buttons[event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + step + buttons.length) % buttons.length]?.focus();
        } },
      actions.map(([label, action]) => button(label, () => {
        menu.current.hidePopover(); trigger.current.focus({ preventScroll: true }); action();
      }, { key: label, role: 'menuitem', className: label === '删除' ? 'lc-danger' : undefined }))));
  }

  return function AssistantChat({ isActive = true }) {
    const [rows, setRows] = useState([]), [chat, setChat] = useState(null);
    const [query, setQuery] = useState(''), [matches, setMatches] = useState(null), [archived, setArchived] = useState(false);
    const [draft, setDraft] = useState(''), [models, setModels] = useState([]), [model, setModel] = useState('');
    const [mode, setMode] = useState('chat');
    const [files, setFiles] = useState([]), [attached, setAttached] = useState([]);
    const [agents, setAgents] = useState([]), [agent, setAgent] = useState('');
    const [view, setView] = useState('chat'), [fileQuery, setFileQuery] = useState(''), [kind, setKind] = useState('all');
    const [preview, setPreview] = useState(null), [description, setDescription] = useState('');
    const [phase, setPhase] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState('');
    const [job, setJob] = useState(null), [failed, setFailed] = useState(null), [stopping, setStopping] = useState(false);
    const [rail, setRail] = useState('auto'), [scrolled, setScrolled] = useState(false), [compact, setCompact] = useState(false);
    const [visible, setVisible] = useState(!document.hidden);
    const [editor, setEditor] = useState(null), [speaking, setSpeaking] = useState('');
    const [tool, setTool] = useState(null);
    const lock = useRef(false), drafts = useRef(new Map()), defaultModel = useRef('');
    const scrollPositions = useRef(new Map()), follow = useRef(true);
    const stream = useRef(null), picker = useRef(null), input = useRef(null), app = useRef(null), search = useRef(null), toggle = useRef(null);
    const busy = Boolean(phase || job);
    const messages = chat?.messages || [];
    const selectedModel = models.find(provider => provider.id === model);
    const libraryOpen = view === 'library';

    useLayoutEffect(() => {
      const element = app.current;
      const observer = new ResizeObserver(() => { if (element.clientWidth) setCompact(element.clientWidth < 720); });
      observer.observe(element);
      return () => observer.disconnect();
    }, []);
    useEffect(() => {
      const change = () => setVisible(!document.hidden);
      document.addEventListener('visibilitychange', change);
      return () => document.removeEventListener('visibilitychange', change);
    }, []);
    function jumpToEnd() {
      if (stream.current) stream.current.scrollTop = stream.current.scrollHeight;
      follow.current = true;
      setScrolled(false);
    }
    function updateScroll() {
      const element = stream.current;
      if (!element) return;
      follow.current = element.scrollHeight - element.clientHeight - element.scrollTop < 64;
      setScrolled(!follow.current);
    }
    useLayoutEffect(() => {
      if (!isActive || !stream.current) return;
      const previous = scrollPositions.current.get(chat?.id);
      if (previous !== undefined) { stream.current.scrollTop = previous; updateScroll(); }
      else jumpToEnd();
    }, [chat?.id, view, isActive]);
    useLayoutEffect(() => {
      if (isActive && follow.current) jumpToEnd();
    }, [messages.length, job?.text, job?.phase, chat?.revision, isActive]);

    function applyFiles(data) {
      setFiles(data.files); setAgents(data.agents);
      setAgent(current => data.agents.some(item => String(item.id) === current) ? current : String(data.defaultAgentId || data.agents[0]?.id || ''));
    }
    const refresh = async () => setRows((await request(chats)).chats);
    useEffect(() => {
      if (!isActive) { setEditor(null); return; }
      let active = true;
      request(chats).then(result => { if (active) setRows(result.chats); }).catch(failure => { if (active) setError(failure.message); });
      request(chats + '/models').then(result => {
        if (!active) return;
        setModels(result.providers); defaultModel.current = result.selected || result.providers[0]?.id || '';
        setModel(current => result.providers.some(provider => provider.id === current) ? current : defaultModel.current);
      }).catch(failure => { if (active) setError(failure.message); });
      request(library).then(result => { if (active) applyFiles(result); }).catch(failure => { if (active) setError(failure.message); });
      return () => { active = false; };
    }, [isActive]);
    useEffect(() => {
      setMatches(null);
      if (!query.trim() || !isActive) return;
      let active = true;
      const timer = setTimeout(() => {
        request(chats + '?q=' + encodeURIComponent(query)).then(result => { if (active) setMatches(result.chats); })
          .catch(failure => { if (active) setError(failure.message); });
      }, 180);
      return () => { active = false; clearTimeout(timer); };
    }, [query, rows, isActive]);
    useEffect(() => {
      if (!job) return;
      let active = true, timer;
      async function poll() {
        try {
          if (isActive && !document.hidden) {
            const { progress } = await request(chats + '/' + job.chatId + '/progress');
            if (active && progress?.messageId === job.messageId) setJob(current => current?.messageId === job.messageId ? { ...current, ...progress } : current);
          }
        } catch { /* The generation request reports any terminal error. */ }
        if (active) timer = setTimeout(poll, job.mode === 'research' ? 1000 : 180);
      }
      timer = setTimeout(poll, 100);
      return () => { active = false; clearTimeout(timer); };
    }, [job?.chatId, job?.messageId, isActive]);
    useEffect(() => {
      if (!isActive && speaking) { window.speechSynthesis?.cancel(); setSpeaking(''); }
    }, [isActive, speaking]);
    useEffect(() => {
      if (!isActive) return;
      function shortcuts(event) {
        if (event.defaultPrevented || event.isComposing || event.target.closest?.('[role="dialog"], [role="menu"]')) return;
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
          event.preventDefault(); setRail('open'); requestAnimationFrame(() => search.current?.focus());
        } else if (event.key === 'Escape' && rail === 'open' && compact) {
          event.preventDefault(); setRail('auto'); toggle.current?.focus();
        }
      }
      window.addEventListener('keydown', shortcuts);
      return () => window.removeEventListener('keydown', shortcuts);
    }, [isActive, rail, compact]);

    async function run(label, action) {
      if (lock.current) return;
      lock.current = true;
      setPhase(label); setError(''); setNotice('');
      try { return await action(); }
      catch (failure) { setError(failure.message); }
      finally { lock.current = false; setPhase(''); }
    }
    function closeCompactRail() {
      if (compact) setRail('auto');
    }
    function switchView(next) {
      if (stream.current && chat) scrollPositions.current.set(chat.id, stream.current.scrollTop);
      setView(next); setPreview(null); setNotice(''); setError(''); closeCompactRail();
    }
    function select(id) {
      if (id && chat?.id === id) { switchView('chat'); return; }
      return run('读取对话…', async () => {
        drafts.current.set(chat?.id || '', { draft, attached, model, mode });
        switchView('chat');
        const next = id ? (await request(chats + '/' + id)).chat : null;
        const saved = id ? drafts.current.get(id) : null;
        setChat(next); setFailed(null);
        setDraft(saved?.draft || ''); setAttached(saved?.attached || []);
        setMode(saved?.mode || next?.messages.findLast(message => message.role === 'user')?.mode || 'chat');
        const provider = saved?.model || next?.providerId;
        setModel(models.some(item => item.id === provider) ? provider : (!id && selectedModel ? model : defaultModel.current));
        requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
      });
    }
    function addAttachment(file) {
      setAttached(values => values.some(value => value.id === file.id) ? values : [...values, file].slice(0, 4));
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
            if (file.size > (image ? 8 : 30) * 1024 * 1024) throw new Error('超过大小限制');
            const content = await dataUrl(file);
            const result = await request(library, 'POST', { name: file.name, base64: content.slice(content.indexOf(',') + 1), thumbnail: await thumbnail(file) });
            count++;
            if (!libraryOpen && selected.length < 4 && !selected.some(entry => entry.id === result.file.id)) selected.push(result.file);
          } catch (failure) { problems.push(file.name + ' · ' + failure.message); }
        }
        setAttached(selected); applyFiles(await request(library));
        if (count) setNotice('已保存到文件库，共 ' + count + ' 份。' + (!libraryOpen && attached.length + count > 4 ? '每条消息最多引用 4 份。' : ''));
        if (problems.length) setError(problems.join('\n'));
      });
    }
    function showPreview(file, page = 1) {
      return run('读取预览…', async () => {
        const data = await request(library + '/' + file.id + '/preview?page=' + page);
        if (preview?.file.id !== file.id) setDescription('');
        if (stream.current && chat) scrollPositions.current.set(chat.id, stream.current.scrollTop);
        setPreview({ file, ...data }); setView('library'); closeCompactRail();
      });
    }
    function promote(file) {
      return run('正在加入知识库…', async () => {
        const result = await request(library + '/' + file.id + '/knowledge', 'POST', { agentId: Number(agent), description });
        setFiles(values => values.map(item => item.id === file.id ? result.file : item));
        setPreview(current => current ? { ...current, file: result.file } : null);
        setNotice('已加入「' + agents.find(item => String(item.id) === agent)?.name + '」的知识库。');
      });
    }

    async function generate(target, messageId, regenerate = false) {
      const question = target.messages.find(message => message.id === messageId);
      const requestMode = question?.mode || 'chat';
      if (requestMode !== 'chat' && !selectedModel?.research) {
        setError('请选择支持联网的模型。'); return;
      }
      if (requestMode !== 'chat' && question?.attachments?.length) {
        setError('这条消息包含附件，请选择支持附件的普通聊天模型。');
        return;
      }
      setFailed(null);
      setJob({ chatId: target.id, messageId, mode: requestMode, startedAt: Date.now(), phase: 'preparing', text: '' });
      setPhase('');
      try {
        const result = await request(chats + '/' + target.id + '/generate', 'POST', { messageId, providerId: model, regenerate, mode: requestMode });
        setChat(result.chat);
      } catch (failure) {
        setFailed({ messageId, regenerate, stopped: failure.message === '回复已停止。' });
        if (failure.message !== '回复已停止。') setError(failure.message);
      } finally {
        setJob(null); setStopping(false);
      }
    }
    function submit(messageId, regenerate = false) {
      if (!selectedModel || (!messageId && !draft.trim() && !attached.length)) return;
      if (!messageId && mode !== 'chat' && !selectedModel.research) {
        setError('请选择支持联网的模型。');
        return;
      }
      if (!messageId && mode !== 'chat' && attached.length) {
        setError('请移除附件，或使用支持附件的普通聊天模型。');
        return;
      }
      return run(messageId ? '' : '保存消息…', async () => {
        if (messageId) {
          await generate(chat, messageId, regenerate);
        } else {
          follow.current = true;
          const target = chat || (await request(chats, 'POST', {})).chat;
          setChat(target);
          const result = await request(chats + '/' + target.id + '/messages', 'POST', {
            text: draft.trim() || '请读取并概括附件。', attachmentIds: attached.map(file => file.id), providerId: model, mode,
          });
          setChat(result.chat); setDraft(''); setAttached([]); drafts.current.delete(target.id); drafts.current.delete('');
          const { messages: saved, ...summary } = result.chat;
          setRows(current => [{ ...summary, count: saved.length, preview: result.message.text.slice(0, 100) }, ...current.filter(row => row.id !== target.id)]);
          await generate(result.chat, result.message.id);
        }
        await refresh();
      });
    }
    async function stop() {
      if (!job || stopping) return;
      setStopping(true);
      try {
        const result = await request(chats + '/' + job.chatId + '/cancel', 'POST', { messageId: job.messageId });
        if (!result.cancelled) setStopping(false);
      }
      catch (failure) { setError(failure.message); setStopping(false); }
    }

    async function update(target, changes, messageId) {
      const suffix = messageId ? '/messages/' + messageId : '';
      const result = await request(chats + '/' + target.id + suffix, 'PUT', { revision: target.revision, ...changes });
      if (chat?.id === target.id) setChat(result.chat);
      return result.chat;
    }
    function changeConversation(row, change) {
      return run('保存对话…', async () => {
        await update(row, change); await refresh();
        if (change.archived && row.id === chat?.id) setArchived(true);
        if (change.archived === false) setArchived(false);
      });
    }
    async function removeConversation(row) {
      if (!await confirmAction({ title: '删除对话', description: '将永久删除「' + row.title + '」及其消息。文件库中的原件会保留。', confirmLabel: '删除对话' })) return;
      await run('删除对话…', async () => {
        await request(chats + '/' + row.id, 'DELETE', { revision: row.revision });
        drafts.current.delete(row.id); scrollPositions.current.delete(row.id);
        if (chat?.id === row.id) {
          setChat(null); setDraft(''); setAttached([]); setFailed(null); switchView('chat');
        }
        await refresh();
      });
    }
    function saveEditor() {
      if (!editor.value.trim()) return;
      return run('正在保存…', async () => {
        const { row, message, value } = editor;
        const updated = await update(row, message ? { text: value } : { title: value }, message?.id);
        setEditor(null);
        if (message && editor.reply && selectedModel) await generate(updated, message.id, true);
        await refresh();
      });
    }
    async function copy(value) {
      try {
        if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
        await navigator.clipboard.writeText(value);
      } catch {
        const previous = document.activeElement, field = document.createElement('textarea');
        field.value = value; field.style.cssText = 'position:fixed;left:-9999px;top:0';
        document.body.append(field); field.select();
        try { if (!document.execCommand('copy')) throw new Error('copy failed'); }
        catch { setError('复制失败，请选中文字后手动复制。'); return; }
        finally { field.remove(); previous?.focus?.({ preventScroll: true }); }
      }
      setNotice('已复制到剪贴板。');
    }
    function openLink(url) {
      request(chats + '/open-link', 'POST', { url }).catch(failure => setError(failure.message));
    }
    function speak(message) {
      const synth = window.speechSynthesis;
      if (!synth || !window.SpeechSynthesisUtterance) return;
      synth.cancel();
      if (speaking === message.id) { setSpeaking(''); return; }
      const utterance = new SpeechSynthesisUtterance(message.text);
      utterance.lang = /[\u3400-\u9fff]/.test(message.text) ? 'zh-CN' : 'en-US';
      utterance.onend = () => setSpeaking(current => current === message.id ? '' : current);
      utterance.onerror = event => {
        setSpeaking(current => current === message.id ? '' : current);
        if (!['canceled', 'interrupted'].includes(event.error)) setError('朗读失败，请检查系统语音设置。');
      };
      setSpeaking(message.id); synth.speak(utterance);
    }
    const visibleFiles = files.filter(file => (kind === 'all' || file.kind === kind) && file.name.toLowerCase().includes(fileQuery.trim().toLowerCase()));
    const status = h(React.Fragment, null,
      phase || notice ? h('p', { className: 'lc-status', role: 'status' }, phase || notice) : null,
      error ? h('p', { className: 'lc-error', role: 'alert' }, error) : null);
    const uploadButton = button(h(React.Fragment, null, icon('upload'), '上传文件'), () => picker.current.click(), { className: 'lc-action', disabled: busy });
    const compose = h(ChatComposer, { isActive, busy, draft, setDraft, attachments: attached, remove: id => setAttached(values => values.filter(file => file.id !== id)),
      providers: models, model, setModel, mode, modes, setMode, input, onSubmit: () => submit(), pick: () => picker.current.click(), openLibrary: () => switchView('library'), openTool: setTool, upload, feedback: setError,
      generating: Boolean(job), stopping, stop,
    });
    function useToolText(value, format) {
      const code = value.trim() ? '请检查以下 '+format+' 代码，找出问题并给出修正版。\n\n'+value : '请用 '+format+' 写代码，实现：';
      const addition = format === 'raw' ? value : code;
      if (draft.length + addition.length > 15998) throw new Error('当前草稿和工具内容超过 16000 字，请先精简草稿。');
      setTool(null);
      setMode('chat');
      switchView('chat');
      setDraft(draft ? draft+'\n\n'+addition : addition);
      requestAnimationFrame(() => input.current?.focus());
    }

    function libraryBody() {
      if(preview) {
        const file=preview.file, included=file.imported.includes(Number(agent));
        return h('div',{className:'lc-library'},button('‹ 全部文件',()=>{setPreview(null);setNotice('');setError('');},{className:'lc-back',disabled:busy}),
          h('h2',null,file.name),
          preview.image?h('img',{className:'lc-preview-image',src:preview.image,alt:file.name}):h('pre',{className:'lc-preview-text'},preview.text || '原件已保存，没有可读取的文字。'),
          preview.pages>1?h('div',{className:'lc-controls'},button('上一页',()=>showPreview(file,preview.page-1),{disabled:busy||preview.page<=1}),h('span',null,preview.page+' / '+preview.pages),button('下一页',()=>showPreview(file,preview.page+1),{disabled:busy||preview.page>=preview.pages})):null,
          file.kind==='image'?h('label',{className:'lc-caption'},'图片说明',h('input',{value:description,placeholder:'可选，用于知识库检索',maxLength:2000,onChange:e=>setDescription(e.target.value)})):null,
          h('div',{className:'lc-controls'},button('用于聊天',()=>{setMode('chat');addAttachment(file);switchView('chat');},{disabled:busy||(!attached.some(f=>f.id===file.id)&&attached.length>=4)}),
            ['xlsx','csv'].includes(file.extension)?button('表格核算',()=>setTool({kind:'office',fileId:file.id}),{className:'lc-action',disabled:busy}):null,
            sourceFiles.has(file.extension)&&preview.pages===1?button('在编程工具打开',()=>setTool({kind:'code',language:file.extension,
              title:file.name.replace(/\.[^.]+$/u,''),text:preview.text}),{className:'lc-action',disabled:busy}):null,
            h('select',{'aria-label':'目标知识库',value:agent,disabled:busy,onChange:e=>setAgent(e.target.value)},agents.map(a=>h('option',{key:a.id,value:String(a.id)},a.name))),
            button(included?'已加入知识库':'加入知识库',()=>promote(file),{className:'lc-primary',disabled:busy||included||!agent})),status);
      }
      return h('div',{className:'lc-library'},h('div',{className:'lc-libtitle'},h('h2',null,'文件库'),uploadButton),
        h('div',{className:'lc-controls'},h('input',{type:'search',value:fileQuery,placeholder:'搜索文件名','aria-label':'搜索文件名',onChange:e=>setFileQuery(e.target.value)}),
          h('select',{'aria-label':'文件类型',value:kind,onChange:e=>setKind(e.target.value)},[['all','全部类型'],['document','文档'],['image','图片']].map(([value,label])=>h('option',{key:value,value},label)))),
        status,visibleFiles.length?h('ul',{className:'lc-filelist'},visibleFiles.map(file=>h('li',{key:file.id},button([
          file.thumbnail?h('img',{key:'thumb',src:file.thumbnail,alt:'',loading:'lazy'}):h('span',{key:'type',className:'lc-filetype'},file.extension.toUpperCase()),
          h('span',{key:'name',className:'lc-filename'},h('strong',null,file.name),h('small',null,formatBytes(file.size)+(file.imported.length?' · 已加入知识库':''))),
          h('span',{key:'open',className:'lc-open'},'预览')],()=>showPreview(file),{disabled:busy})))):h('p',{className:'lc-muted'},files.length?'没有匹配的文件。':'上传后，可以在这里预览文件、用于聊天，或加入知识库。'));
    }

    function conversationMenu(row) {
      const actions = [
        ['重命名', () => setEditor({ row, value: row.title })],
        [row.pinned ? '取消置顶' : '置顶', () => changeConversation(row, { pinned: !row.pinned })],
        [row.archived ? '取消归档' : '归档', () => changeConversation(row, { archived: !row.archived })],
        ['删除', () => removeConversation(row)],
      ];
      return h(ConversationMenu, { row, busy, actions, isActive });
    }
    function section(label, items) {
      return items.length ? h(React.Fragment, { key: label }, h('h3', null, label), items.map(row =>
        h('div', { key: row.id, className: 'lc-conversation', 'data-current': !libraryOpen && chat?.id === row.id },
          button(h(React.Fragment, null, row.pinned ? glyph('pin') : null, h('span', null, row.title)), () => select(row.id),
            { title: row.title, 'aria-current': !libraryOpen && chat?.id === row.id ? 'page' : undefined, disabled: busy }),
          conversationMenu(row)))) : null;
    }
    function renderMessage(message) {
      const isUser = message.role === 'user';
      const lastAnswer = messages.findLast(item => item.role === 'assistant' && item.replyTo === message.id && !item.stale);
      const precedingUser = message.replyTo && messages.find(item => item.id === message.replyTo && item.role === 'user');
      const stamp = message.createdAt && timeLabel.format(new Date(message.createdAt));
      const sources = webSources(message.sources);
      const allowedLinks = message.mode === 'search' || message.mode === 'research' ? new Set(sources.map(source => source.url)) : undefined;
      const attachments = message.attachments?.map(reference => {
        const file = files.find(item => item.id === reference.id) || { ...reference, imported: [] };
        return button(h(React.Fragment, null, file.thumbnail ? h('img', { src: file.thumbnail, alt: '' }) : icon('book'), h('span', null, file.name)),
          () => showPreview(file), { className: 'lc-file-chip', key: file.id, disabled: busy, title: file.name });
      });
      return h(React.Fragment, { key: message.id },
        h('article', { className: 'lc-message ' + message.role, 'aria-label': isUser ? '你' : 'LumaFlow', 'data-stale': Boolean(message.stale) },
          isUser ? null : h(Completion, { message }),
          attachments?.length ? h('div', { className: 'lc-chips' }, attachments) : null,
          isUser ? h('p', { className: 'lc-bubble' }, message.text) :
            h('div', { className: 'lc-answer' }, renderAnswer(h, message.text, { link: openLink, copy, allowedLinks,
              editCode: (text,language) => setTool({ kind:'code',text,language }), busy })),
          sources.length ? h('details', { className: 'lc-sources' },
            h('summary', null, glyph('globe'), h('span', null, '网页来源 · ' + sources.length), glyph('down')),
            h('ol', null, sources.map(source => h('li', { key: source.url, value: source.number },
              button(h(React.Fragment, null, h('span', { className: 'lc-source-number', 'aria-hidden': true }, source.number),
                h('span', { className: 'lc-source-label' }, h('strong', null, source.title),
                  h('small', null, new URL(source.url).hostname)), glyph('external')),
              () => openLink(source.url), { title: source.url }))))) : null,
          message.stale ? h('span', { className: 'lc-muted' }, '原问题已编辑') : null,
          h('div', { className: 'lc-message-actions' },
            iconButton('copy', '复制消息', () => copy(message.text)),
            !isUser ? iconButton('download', '导出文档', () => setTool({kind:'word',title:chat?.title,text:message.text}), { disabled:busy }) : null,
            isUser ? iconButton('edit', '编辑消息', () => setEditor({ row: chat, message, value: message.text, reply: Boolean(selectedModel) }), { disabled: busy }) : null,
            !isUser && precedingUser && !message.stale ? button(icon('refresh'), () => submit(precedingUser.id, true), { className: 'lc-icon', title: '重新生成', 'aria-label': '重新生成', disabled: busy || !selectedModel }) : null,
            !isUser && !message.stale ? ['helpful', 'unhelpful'].map(feedback => iconButton(feedback === 'helpful' ? 'thumb' : 'thumbDown', feedback === 'helpful' ? '有帮助' : '没有帮助',
              () => run('保存评价…', () => update(chat, { feedback: message.feedback === feedback ? null : feedback }, message.id)),
              { key: feedback, 'aria-pressed': message.feedback === feedback, disabled: busy })) : null,
            !isUser && window.speechSynthesis ? iconButton(speaking === message.id ? 'stop' : 'speaker', speaking === message.id ? '停止朗读' : '朗读回复', () => speak(message)) : null,
            stamp ? h('time', { dateTime: new Date(message.createdAt).toISOString(), title: message.model || undefined }, stamp) : null)),
        job?.messageId === message.id ? h(Activity, { job, link: openLink }) : null,
        !busy && failed?.messageId === message.id ? h('div', { className: 'lc-recovery' },
          h('span', null, failed.stopped ? '已停止生成' : '回复生成失败'),
          button('重试', () => submit(message.id, failed.regenerate), { disabled: !selectedModel })) : null,
        !busy && !failed && isUser && !lastAnswer && (message === messages.at(-1) || chat?.messages.some(item => item.stale && item.replyTo === message.id)) ?
          h('div', { className: 'lc-recovery' }, button('生成回复', () => submit(message.id), { disabled: !selectedModel })) : null);
    }

    const filtered = (query.trim() ? matches || [] : rows).filter(row => Boolean(row.archived) === archived);
    const railVisible = rail === 'open' || (rail === 'auto' && !compact);
    return h('div', { className: 'lc-app', 'data-rail': rail, 'data-active': isActive, 'data-visible': visible, ref: app },
      h('link', { rel: 'stylesheet', href: new URL('./assistant-chat.css', import.meta.url).href }),
      h('input', { ref: picker, type: 'file', multiple: true, accept: accepted, hidden: true, 'aria-label': '选择上传文件',
        onChange: event => { const list = Array.from(event.target.files); event.target.value = ''; upload(list); } }),
      h('aside', { id: 'lc-rail', className: 'lc-rail', 'aria-label': '聊天侧边栏' },
        h('div', { className: 'lc-brand' }, h('span', { className: 'lc-mark' }, glyph('mark')), h('span', null, 'LumaFlow Chat')),
        button(h(React.Fragment, null, glyph('plus'), '新聊天'), () => select(null), { className: 'lc-new', disabled: busy }),
        button(h(React.Fragment, null, icon('archive'), '文件库'), () => switchView('library'), { className: 'lc-liblink', 'aria-current': libraryOpen ? 'page' : undefined, disabled: busy }),
        h('label', { className: 'lc-search' }, icon('search'), h('input', { ref: search, type: 'search', placeholder: '搜索对话', 'aria-label': '搜索对话', value: query, maxLength: 120, onChange: event => setQuery(event.target.value) })),
        h('div', { className: 'lc-list' },
          archived ? section('已归档', filtered) : [section('置顶', filtered.filter(row => row.pinned)), section('最近对话', filtered.filter(row => !row.pinned))],
          !filtered.length ? h('p', { className: 'lc-muted' }, query.trim() ? matches ? '没有匹配的对话' : '正在搜索…' : archived ? '暂无归档对话' : '暂无对话') : null),
        button(h(React.Fragment, null, icon(archived ? 'chat' : 'archive'), archived ? '返回最近对话' : '已归档对话'), () => setArchived(!archived),
          { className: 'lc-archive-toggle', 'aria-pressed': archived })),
      button('', () => { setRail('auto'); toggle.current?.focus(); }, { className: 'lc-shade', 'aria-label': '收起侧边栏', tabIndex: -1 }),
      h('section', { className: 'lc-body' },
        h('header', { className: 'lc-bar' },
          iconButton('panel', '聊天侧边栏', () => setRail(railVisible ? 'closed' : 'open'), { ref: toggle, className: 'lc-icon lc-toggle', 'aria-controls': 'lc-rail', 'aria-expanded': railVisible }),
          h('span', { className: 'lc-title', title: chat?.title }, libraryOpen ? '文件库' : chat?.title || '新聊天'),
          !libraryOpen && chat ? conversationMenu(chat) : null,
          button(h(React.Fragment, null, icon(libraryOpen ? 'chat' : 'archive'), h('span', null, libraryOpen ? '返回聊天' : '文件库')),
            () => switchView(libraryOpen ? 'chat' : 'library'), { className: 'lc-barlink', disabled: busy })),
        libraryOpen ? libraryBody() :
          h('div', { className: 'lc-stage', 'data-empty': !messages.length },
            messages.length ? h('div', { className: 'lc-messages', ref: stream, role: 'region', 'aria-label': '聊天记录', onScroll: updateScroll },
              h('div', { className: 'lc-flow' }, messages.map(renderMessage))) :
              h('div', { className: 'lc-welcome' }, h('span', { className: 'lc-mark' }, chatGlyph(h, 'mark', 25)), h('h2', null, '今天想聊点什么？')),
            h('div', { className: 'lc-bottom' }, scrolled && messages.length ? iconButton('arrowDown', '跳到最新消息', jumpToEnd, { className: 'lc-icon lc-jump' }) : null,
              status, compose))),
      tool && isActive ? h(ChatToolDialog, { tool,files,close:()=>setTool(null),upload:()=>picker.current.click(),useInChat:useToolText,setNotice }) : null,
      editor && isActive ? h(Modal, { title: editor.message ? '编辑消息' : '重命名对话', onClose: () => setEditor(null), busy, initialFocus: '[data-chat-edit]' },
        h('form', { id: 'lc-editor', className: 'lc-editor', onSubmit: event => { event.preventDefault(); saveEditor(); } },
          h('label', null, editor.message ? '消息内容' : '对话名称',
            h(editor.message ? 'textarea' : 'input', { 'data-chat-edit': true, value: editor.value, rows: editor.message ? 5 : undefined,
              maxLength: editor.message ? 16000 : 120, required: true, disabled: busy, onChange: event => setEditor({ ...editor, value: event.target.value }) })),
          editor.message && selectedModel ? h('label', { className: 'lc-check' }, h('input', { type: 'checkbox', checked: editor.reply, onChange: event => setEditor({ ...editor, reply: event.target.checked }) }), '保存后重新生成回复') : null),
        h('div', { className: 'lf-modal-actions' }, button('取消', () => setEditor(null), { className: 'lf-button', disabled: busy }),
          h('button', { type: 'submit', form: 'lc-editor', className: 'lf-button primary', disabled: busy || !editor.value.trim() }, '保存'))) : null);
  };
}
