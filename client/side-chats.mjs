import { animate } from './interaction-core.mjs';
import { chatGlyph, renderAnswer } from './chat-message.mjs';

const beijingDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' });
const beijingTime = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export function createSideChats(ui) {
  const { React, h, api, request, Icon, Button, Modal, confirmAction } = ui;
  function ReplyReference({ entry }) {
    const messages = entry.incomingMessages?.length ? entry.incomingMessages.map(message => message.text) : [entry.incomingMessage];
    const incoming = messages.filter(text => text && text !== '—').join('\n');
    return incoming ? h('button', { type: 'button', className: 'lf-reply-reference', title: incoming, onClick: () => { const source = document.getElementById('lf-incoming-' + entry.id); source?.scrollIntoView({ behavior: 'instant', block: 'nearest' }); void animate(source, [{ backgroundColor: '#e7f1eb' }, { backgroundColor: 'transparent' }], 400); } },
      h('strong', null, '回复 ' + (entry.conversation || '客户') + (messages.length > 1 ? ' 的 ' + messages.length + ' 条来信' : ' 的来信')), h('span', null, incoming.slice(0, 160))) : null;
  }
  function SideChatWorkspace({ children, isActive = true, sidebarOpen, wide, setSidebar }) {
    const sideRequest = (route, method, body) => request(route + '?scope=reception', method, body);
    const link = url => request('/local/chats/open-link', 'POST', { url }).catch(failure => setError(failure.message));
    const copy = value => navigator.clipboard.writeText(value).catch(() => setError('复制失败，请选中文字后复制。'));
    const [mainTitle, setMainTitle] = React.useState('主对话');
    const [savingName, setSavingName] = React.useState(false);
    const [chats, setChats] = React.useState([]), [selected, setSelected] = React.useState(null), [chat, setChat] = React.useState(null);
    const [query, setQuery] = React.useState(''), [error, setError] = React.useState(''), [loading, setLoading] = React.useState(false), [generating, setGenerating] = React.useState(false);
    const [editor, setEditor] = React.useState(null), [editText, setEditText] = React.useState(''), [editError, setEditError] = React.useState('');
    const [draft, setDraft] = React.useState(''), [pending, setPending] = React.useState(false);
    const active = React.useRef({ selected, chat, isActive }); active.current = { selected, chat, isActive };
    const drafts = React.useRef(new Map()), sending = React.useRef(new Set()), generation = React.useRef(0), mounted = React.useRef(true), messagesEnd = React.useRef(null), listRef = React.useRef(null);
    async function refresh() { try { const result = await sideRequest('/local/chats'); if (mounted.current) setChats(result.chats); } catch (failure) { if (mounted.current) setError(failure.message); } }
    async function load(id) { const run = ++generation.current; setLoading(true); setError(''); try { const result = await sideRequest('/local/chats/' + id); if (mounted.current && run === generation.current) { setChat(result.chat); setGenerating(result.chat.generating || false); } } catch (failure) { if (mounted.current && run === generation.current) setError(failure.message); } finally { if (mounted.current && run === generation.current) setLoading(false); } }
    React.useEffect(() => {
      mounted.current = true; void refresh(); let received = false;
      const stop = api.onState(state => { received = true; setPending(state.isRunning && state.pendingReplyAvailable); }); api.getState().then(state => { if (!received && mounted.current) setPending(state.isRunning && state.pendingReplyAvailable); }).catch(() => {});
      const main = () => { setSelected(null); setError(''); };
      window.addEventListener('lf:reception-main', main);
      return () => { mounted.current = false; generation.current++; stop(); window.removeEventListener('lf:reception-main', main); };
    }, []);
    React.useEffect(() => { if (isActive) void refresh(); }, [isActive]);
    React.useEffect(() => {
      request('/local/chats/reception-title').then(result => { if (mounted.current) setMainTitle(result.title); })
        .catch(failure => { if (mounted.current) setError(failure.message); });
    }, []);
    React.useEffect(() => { generation.current++; setChat(null); if (selected) void load(selected); let saved = drafts.current.get(selected); if (saved === undefined && selected) { try { saved = localStorage.getItem('lumaflow.sidechat.draft.' + selected) || ''; } catch {} } setDraft(saved || ''); }, [selected]);
    React.useEffect(() => { messagesEnd.current?.scrollIntoView({ behavior: 'instant', block: 'end' }); }, [selected, chat?.messages.length]);
    function closeSidebar() { setSidebar('closed'); }
    function select(id) { setSelected(id); setError(''); if (!wide) closeSidebar(); }
    async function transfer() {
      const target = active.current.chat;
      if (!target) return;
      if (draft.trim()) { setError('请先处理该对话的未发送草稿，再移动。'); return; }
      try {
        await sideRequest('/local/chats/' + target.id, 'PUT', { revision: target.revision, scope: 'assistant' });
        select(null); await refresh();
      } catch (failure) { setError(failure.message); }
    }
    function updateDraft(value) { setDraft(value); drafts.current.set(selected, value); if (selected) { try { localStorage.setItem('lumaflow.sidechat.draft.' + selected, value); } catch {} } }
    function edit(mode, message) {
      const target = active.current.chat;
      const initial = mode === 'main' ? mainTitle : mode === 'new' ? beijingDate.format()
        : mode === 'rename' ? target.title : message.text;
      setEditor({ mode, message, chat: target, initial });
      setEditText(initial);
      setEditError('');
    }
    async function saveEdit() {
      if (savingName) return;
      setSavingName(true); setEditError('');
      try {
        if (editor.mode === 'main') {
          const result = await request('/local/chats/reception-title', 'PUT', { title: editText.trim() });
          setMainTitle(result.title); setEditor(null); return;
        }
        if (editor.mode === 'new') { const result = await sideRequest('/local/chats', 'POST', { title: editText.trim() === editor.initial ? undefined : editText.trim() || undefined }); setEditor(null); await refresh(); select(result.chat.id); return; }
        const target = editor.chat, route = '/local/chats/' + target.id + (editor.mode === 'message' ? '/messages/' + editor.message.id : '');
        const result = await sideRequest(route, 'PUT', { revision: target.revision, ...(editor.mode === 'rename' ? { title: editText.trim() } : { text: editText.trim() }) });
        if (active.current.selected === target.id) setChat(result.chat); setEditor(null); await refresh();
      } catch (failure) { setEditError(failure.message); }
      finally { setSavingName(false); }
    }
    async function remove(message) {
      const target = active.current.chat; if (!target) return;
      if (!await confirmAction({ title: message ? '删除这条本地消息' : '删除本地对话', description: message ? '删除后无法恢复。其他消息和微信接待记录会保留。' : '将删除“' + target.title + '”及其 ' + target.messages.length + ' 条本地消息。无法撤销，不影响微信聊天。', confirmLabel: message ? '删除消息' : '删除对话' })) return;
      try { const result = await sideRequest('/local/chats/' + target.id + (message ? '/messages/' + message.id : ''), 'DELETE', { revision: target.revision }); if (!message) { drafts.current.delete(target.id); try { localStorage.removeItem('lumaflow.sidechat.draft.' + target.id); } catch {} } if (active.current.selected === target.id) { if (message) setChat(result.chat); else select(null); } await refresh(); } catch (failure) { setError(failure.message); }
    }
    async function generate(target, messageId) {
      setGenerating(true); try { const result = await sideRequest('/local/chats/' + target + '/generate', 'POST', { messageId, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }); if (active.current.selected === target) setChat(result.chat); await refresh(); } catch (failure) { if (active.current.selected === target) setError(failure.message); } finally { if (active.current.selected === target) setGenerating(false); }
    }
    async function send() {
      const id = selected, content = draft.trim(), originalDraft = draft; if (!id || !content || generating || sending.current.has(id)) return;
      sending.current.add(id); setError('');
      try {
        const saved = await sideRequest('/local/chats/' + id + '/messages', 'POST', { text: content, role: 'user' });
        if (drafts.current.get(id) === originalDraft) { drafts.current.set(id, ''); try { localStorage.removeItem('lumaflow.sidechat.draft.' + id); } catch {} }
        if (active.current.selected === id) { setDraft(value => value === originalDraft ? '' : value); setChat(saved.chat); }
        await refresh(); await generate(id, saved.message.id);
      } finally { sending.current.delete(id); }
    }
    const visible = chats.filter(row => (row.title + ' ' + row.preview).normalize('NFKC').toLowerCase().includes(query.normalize('NFKC').toLowerCase()));
    const sidebar = () => h('div', { className: 'lf-sidechat-sidebar-content' },
      h('div', { className: 'lf-sidechat-records', role: 'group', 'aria-label': '接待记录' },
      h('h3', { className: 'lf-sidechat-group-heading' }, '接待记录'),
      h('label', { className: 'lf-inbox-search' }, h(Icon, { name: 'search', size: 17 }), h('input', { type: 'search', value: query, onChange: event => setQuery(event.target.value), 'aria-label': '搜索对话', placeholder: '搜索对话' })),
      h('div', { className: 'lf-sidechat-main-row' },
      h(Button, { className: 'lf-sidechat-main ' + (!selected ? 'selected' : ''), 'aria-pressed': !selected, title: mainTitle, dismiss: !wide, onClick: () => select(null) }, h(Icon, { name: 'chat', size: 18 }), h('span', { className: 'lf-sidechat-main-name' }, mainTitle), pending ? h('span', { className: 'lf-sidechat-pending' }, '待确认') : null),
      h(Button, { className: 'lf-sidechat-name-button', 'aria-label': '命名主对话', title: '命名主对话', onClick: () => { if (!wide) closeSidebar(); edit('main'); } }, chatGlyph(h, 'edit', 16))),
      h('div', { className: 'lf-sidechat-list-heading' }, h('span', null, '侧聊'), h(Button, { 'aria-label': '新建本地对话', title: '新建本地对话', onClick: () => { if (!wide) closeSidebar(); edit('new'); } }, '+')),
      error && !selected ? h('p', { role: 'alert', className: 'lf-error' }, error) : null,
      h('div', { className: 'lf-sidechat-list', ref: listRef }, visible.length ? visible.map(row => h(Button, { key: row.id, className: 'lf-sidechat-item ' + (selected === row.id ? 'selected' : ''), 'aria-pressed': selected === row.id, title: row.title, dismiss: !wide, onClick: () => select(row.id) }, h('strong', null, row.title), h('span', null,
        Number.isFinite(row.createdAt) ? h('time', { dateTime: new Date(row.createdAt).toISOString(), title: '创建时间（北京时间）' }, beijingTime.format(row.createdAt)) : null,
        Number.isFinite(row.createdAt) ? ' · ' : '', row.preview || '还没有消息'))) : h('p', { className: 'lf-footnote' }, query ? '没有匹配对话' : '点击 +，开始一段新对话。'))));
    const ready = chat?.id === selected;
    return h('div', { className: 'lf-sidechat-workspace', 'data-sidebar-visible': wide && sidebarOpen },
      wide && sidebarOpen ? h('aside', { className: 'lf-sidechat-sidebar', 'aria-label': '对话记录' }, sidebar()) : null,
      h('div', { className: 'lf-sidechat-main-panel', hidden: Boolean(selected) }, React.cloneElement(children, { receptionTitle: mainTitle })),
      selected ? h('section', { className: 'lf-local-chat', 'aria-label': '本地对话' },
        h('header', { className: 'lf-local-chat-heading' }, h('div', null, h('h2', null, ready ? chat.title : '正在读取对话…'), h('span', null, '接待侧聊')), h('div', { className: 'lf-actions' }, h(Button, { disabled: !ready || generating, onClick: () => edit('rename') }, '重命名'), h(Button, { disabled: !ready || generating, onClick: transfer }, '移到 Chat'), h(Button, { disabled: !ready || generating, danger: true, onClick: () => remove() }, '删除'))),
        pending ? h('div', { className: 'lf-sidechat-attention' }, h('span', null, '微信接待有回复待确认'), h(Button, { onClick: () => select(null) }, '返回主对话')) : null,
        h('div', { className: 'lf-local-chat-messages', 'aria-live': 'polite' },
          ready && !chat.messages.length ? h('div', { className: 'lf-sidechat-empty' }, h(Icon, { name: 'chat', size: 32 }), h('h3', null, '从一个问题开始'), h('p', null, '使用已配置的模型交流，也可以编辑这段对话。')) : null,
          ready ? chat.messages.map(message => h('article', { key: message.id, className: 'lf-local-message ' + message.role }, h('header', null, h('strong', null, message.role === 'user' ? '你' : 'LumaFlow'), message.manuallyEdited ? h('span', null, '本地编辑') : null, h('time', null, new Date(message.createdAt).toLocaleString('zh-CN', { hour: '2-digit', minute: '2-digit' })), h(Button, { disabled: generating, onClick: () => edit('message', message), 'aria-label': '编辑消息' }, '编辑'), h(Button, { disabled: generating, danger: true, onClick: () => remove(message), 'aria-label': '删除消息' }, '删除')),
            message.replyTo ? h('div', { className: 'lf-local-reply-to' }, (message.stale ? '原问题已编辑 · 此回复基于：' : '回复：') + (message.replyToText || chat.messages.find(row => row.id === message.replyTo)?.text || '原消息已删除').slice(0, 120)) : null, h('div', { className: 'lf-markdown' }, renderAnswer(h, message.text, { link, copy })), message.role === 'user' && !chat.messages.some(row => row.replyTo === message.id && !row.stale) ? h(Button, { disabled: generating, onClick: () => generate(chat.id, message.id) }, '生成回复') : null)) : loading ? h('p', { className: 'lf-footnote', role: 'status' }, '正在读取对话…') : null,
          generating ? h('p', { className: 'lf-footnote', role: 'status' }, '正在生成回复…') : null, h('div', { ref: messagesEnd })),
        h('div', { className: 'lf-local-chat-composer' }, error ? h('p', { className: 'lf-error', role: 'alert' }, error) : null, h('textarea', { value: draft, maxLength: 16000, placeholder: '输入消息…', 'aria-label': '本地对话消息', onChange: event => updateDraft(event.target.value), onKeyDown: event => { if (!event.isComposing && !event.repeat && (event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); void send().catch(failure => setError(failure.message)); } } }),
          h('div', { className: 'lf-local-chat-composer-actions' }, h('span', null, '本地对话 · Ctrl + Enter 发送'), generating ? h(Button, { onClick: () => sideRequest('/local/chats/' + selected + '/cancel', 'POST') }, '停止生成') : h(Button, { primary: true, disabled: !ready || !draft.trim(), onClick: async () => { try { await send(); } catch (failure) { setError(failure.message); } } }, '发送')))) : null,
      !wide && sidebarOpen && isActive ? h(Modal, { title: '对话记录', onClose: closeSidebar, className: 'lf-sidechat-picker' }, sidebar()) : null,
      editor && isActive ? h(Modal, { title: editor.mode === 'main' ? '命名主对话' : editor.mode === 'new' ? '新建本地对话' : editor.mode === 'rename' ? '重命名对话' : '编辑本地消息', busy: savingName, initialFocus: 'input,textarea', onClose: () => setEditor(null), onBeforeClose: () => editText === editor.initial || confirmAction({ title: '放弃未保存的修改', description: '关闭后会丢失这次编辑，已保存的对话仍会保留。', confirmLabel: '放弃修改' }) },
        h('label', { className: 'lf-field' }, h('span', null, editor.mode === 'message' ? '消息内容' : '对话名称'), h(editor.mode === 'message' ? 'textarea' : 'input', { value: editText, maxLength: editor.mode === 'message' ? 16000 : 120, placeholder: editor.mode === 'new' ? '默认使用北京时间当天的日期' : '', onChange: event => setEditText(event.target.value) })), editError ? h('p', { className: 'lf-error', role: 'alert' }, editError) : null,
        h('div', { className: 'lf-modal-actions' }, h(Button, { dismiss: true, onClick: () => setEditor(null) }, '取消'), h(Button, { primary: true, disabled: savingName || (editor.mode !== 'new' && !editText.trim()), onClick: saveEdit }, editor.mode === 'new' ? '创建对话' : '保存'))) : null);
  }
  return { SideChatWorkspace, ReplyReference };
}
