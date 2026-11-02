import { animate } from './interaction-core.mjs';

export function createMessageWorkspace(ui) {
  const { React, h, api, request, Icon, Button, Modal, SkeletonRows, confirmAction } = ui;
  const kinds = { all: '全部', private: '私聊', group: '群聊', unknown: '待识别' }, platforms = { wechat: '微信', wecom: '企业微信', qq: 'QQ', whatsapp: 'WhatsApp' };
  const date = seconds => seconds ? new Date(seconds * 1000).toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }) : '时间待识别';
  const replyLabels = { sent: '本机记录为已发送', failed: '发送记录有异常', skipped: '已跳过或作废', no_reply: '本轮无需回复', draft: '草稿已生成 · 未确认发送' };
  return function MessageWorkspace({ children, archive = false, isActive = true }) {
    const [runtime, setRuntime] = React.useState({ platform: 'wechat', isRunning: false, pendingReplyAvailable: false }), [data, setData] = React.useState({ conversations: [], counts: {}, total: 0 });
    const [kind, setKind] = React.useState('all'), [query, setQuery] = React.useState(''), [selected, setSelected] = React.useState(null), [detail, setDetail] = React.useState(null), [loading, setLoading] = React.useState(false), [error, setError] = React.useState('');
    const [wide, setWide] = React.useState(() => matchMedia('(min-width:1280px)').matches), [railOpen, setRailOpen] = React.useState(() => matchMedia('(min-width:1280px)').matches), [editing, setEditing] = React.useState(false);
    const [customer, setCustomer] = React.useState(''), [editKind, setEditKind] = React.useState('unknown'), [editError, setEditError] = React.useState('');
    const [notice, setNotice] = React.useState('');
    const current = React.useRef({ runtime, kind, query, selected, isActive, detail }); current.current = { runtime, kind, query, selected, isActive, detail };
    const indexGeneration = React.useRef(0), detailGeneration = React.useRef(0), mounted = React.useRef(true), history = React.useRef(null);
    React.useEffect(() => {
      mounted.current = true; let received = false;
      const accept = state => { const next = { platform: state.platform, isRunning: state.isRunning, pendingReplyAvailable: state.pendingReplyAvailable, currentConversation: state.currentConversation }; setRuntime(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next); };
      const stop = api.onState(state => { received = true; accept(state); }); api.getState().then(state => { if (mounted.current && !received) accept(state); }).catch(() => {});
      const media = matchMedia('(min-width:1280px)'), resize = () => { setWide(media.matches); if (!media.matches) setRailOpen(false); };
      const toggle = event => { if (current.current.isActive && event.detail?.page === (archive ? 'imports' : 'chat')) setRailOpen(value => !value); }; media.addEventListener('change', resize); window.addEventListener('lf:inbox-toggle', toggle);
      return () => { mounted.current = false; indexGeneration.current++; detailGeneration.current++; stop(); media.removeEventListener('change', resize); window.removeEventListener('lf:inbox-toggle', toggle); };
    }, []);
    async function refresh() {
      const run = ++indexGeneration.current, value = current.current;
      try { const next = await request('/local/inbox?platform=' + value.runtime.platform + '&kind=' + value.kind + '&query=' + encodeURIComponent(value.query)); if (mounted.current && run === indexGeneration.current) { setData(next); setError(''); } }
      catch (failure) { if (mounted.current && run === indexGeneration.current) setError(failure.message); }
    }
    async function loadDetail(id = current.current.selected) {
      if (!id) return;
      const run = ++detailGeneration.current; setLoading(true);
      try { const next = await request('/local/inbox/' + id); if (mounted.current && run === detailGeneration.current) { setDetail(previous => { if (previous?.conversation.id !== id || !previous.loadedEarlier) return next; const records = new Map(previous.records.map(record => [record.id, record])); next.records.forEach(record => records.set(record.id, record)); return { ...next, loadedEarlier: true, hasEarlier: previous.hasEarlier, records: [...records.values()].sort((a,b) => a.occurredAt - b.occurredAt) }; }); setError(''); } }
      catch (failure) { if (mounted.current && run === detailGeneration.current) setError(failure.message); }
      finally { if (mounted.current && run === detailGeneration.current) setLoading(false); }
    }
    React.useEffect(() => { setSelected(null); setDetail(null); }, [runtime.platform]);
    React.useEffect(() => { const timer = setTimeout(() => void refresh(), query ? 250 : 0); return () => { clearTimeout(timer); indexGeneration.current++; }; }, [runtime.platform, kind, query]);
    React.useEffect(() => { void loadDetail(selected); if (selected) history.current?.querySelector('h2')?.focus({ preventScroll: true }); return () => { detailGeneration.current++; }; }, [selected]);
    React.useEffect(() => { if (!isActive) { if (!wide) setRailOpen(false); return; } void refresh(); const timer = setInterval(() => { void refresh(); if (current.current.selected) void loadDetail(); }, runtime.isRunning ? 3000 : 10000); const visible = () => { if (!document.hidden) { void refresh(); if (current.current.selected) void loadDetail(); } }; document.addEventListener('visibilitychange', visible); return () => { clearInterval(timer); document.removeEventListener('visibilitychange', visible); }; }, [runtime.isRunning, isActive]);
    React.useEffect(() => { const changed = event => { void refresh(); if (current.current.selected === event.detail?.conversationId) { detailGeneration.current++; setDetail(null); if (event.detail.removedConversation) setSelected(null); else void loadDetail(); } }; window.addEventListener('lf:inbox-changed', changed); return () => window.removeEventListener('lf:inbox-changed', changed); }, []);
    function select(id) { setSelected(id); setError(''); if (!wide) setRailOpen(false); }
    function edit() { setCustomer(detail.conversation.customerName || ''); setEditKind(detail.conversation.kind); setEditError(''); setEditing(true); }
    async function saveLabel() { setEditError(''); try { await request('/local/inbox/' + selected + '/label', 'PUT', { customerName: customer.trim(), kind: editKind }); await Promise.all([refresh(), loadDetail()]); setEditing(false); } catch (failure) { setEditError(failure.message); } }
    async function removeRecord(record) {
      const active = current.current.detail?.conversation; if (!active || active.id !== current.current.selected) return;
      const count = record ? 1 : active.recordCount;
      if (!await confirmAction({ title: record ? '删除这条接待记录' : '删除此会话记录', description: '将删除“' + active.title + '”的 ' + count + ' 条本机接待记录及对应发送回执。无法撤销，不会删除微信聊天、已生成的记忆或导入资料，也不会停止当前托管。', confirmLabel: record ? '删除这条记录' : '删除 ' + count + ' 条记录' })) return;
      try { const result = await request('/local/inbox/' + active.id, 'DELETE', record ? { recordId: record.id } : { deleteVersion: active.deleteVersion }); setNotice('已删除 ' + result.deleted + ' 条本机接待记录'); window.dispatchEvent(new CustomEvent('lf:inbox-changed', { detail: { conversationId: active.id, removedConversation: result.removedConversation } })); }
      catch (failure) { setError(failure.message); }
    }
    async function earlier() { const active = current.current, before = active.detail?.records[0]?.id; if (!active.selected || !before) return; try { const next = await request('/local/inbox/' + active.selected + '?before=' + encodeURIComponent(before)); if (mounted.current && current.current.selected === active.selected) setDetail(previous => { const records = new Map([...next.records, ...previous.records].map(record => [record.id, record])); return { ...previous, loadedEarlier: true, hasEarlier: next.hasEarlier, records: [...records.values()].sort((a,b) => a.occurredAt - b.occurredAt) }; }); } catch (failure) { if (current.current.selected === active.selected) setError(failure.message); } }
    const rail = () => h('div', { className: 'lf-inbox-rail-content' },
      h('div', { className: 'lf-inbox-heading' }, h('div', null, h('h2', null, '会话分类'), h('span', null, runtime.isRunning ? '托管识别后自动更新' : '查看本机已有记录')), h(Button, { 'aria-label': '刷新会话', title: '刷新会话', onClick: refresh }, h(Icon, { name: 'refresh', size: 16 }))),
      h('label', { className: 'lf-inbox-search' }, h(Icon, { name: 'search', size: 16 }), h('input', { type: 'search', value: query, 'aria-label': '搜索客户或群聊', placeholder: '搜索客户或群聊', onChange: event => setQuery(event.target.value) })),
      h('div', { className: 'lf-inbox-filters', role: 'group', 'aria-label': '会话类型' }, Object.entries(kinds).map(([id, label]) => h('button', { key: id, type: 'button', 'aria-pressed': kind === id, onClick: () => setKind(id) }, label, h('span', null, data.counts[id] || 0)))),
      h(Button, { className: 'lf-inbox-live ' + (!selected ? 'selected' : ''), dismiss: !wide, onClick: () => { setSelected(null); if (!wide) setRailOpen(false); } }, h(Icon, { name: 'chat', size: 18 }), h('span', null, archive ? '全部接待记录' : '当前接待'), runtime.pendingReplyAvailable ? h('i', { 'aria-label': '有回复待确认' }) : null),
      error ? h('p', { className: 'lf-error', role: 'alert' }, error) : null,
      notice ? h('p', { className: 'lf-inbox-notice', role: 'status' }, notice) : null,
      h('div', { className: 'lf-inbox-conversations', 'aria-label': '已同步的会话' }, data.conversations.length ? data.conversations.map(row => h(Button, { key: row.id, className: 'lf-inbox-conversation ' + (row.id === selected ? 'selected' : ''), 'aria-pressed': row.id === selected, dismiss: !wide, onClick: () => select(row.id) },
        h('span', { className: 'lf-inbox-row-top' }, h('strong', null, row.title), h('small', null, kinds[row.kind] || kinds.unknown)), h('span', { className: 'lf-inbox-row-customer' }, row.customerName ? '客户：' + row.customerName : row.kind === 'private' ? '客户昵称：' + row.title : '客户未关联'),
        h('span', { className: 'lf-inbox-row-preview' }, (row.latest.senderNames?.length ? row.latest.senderNames.join('、') + '：' : '') + row.latest.incoming), h('span', { className: 'lf-inbox-row-bottom' }, h('time', null, date(row.updatedAt)), h('small', null, row.recordCount + ' 条识别记录')))) : h('div', { className: 'lf-inbox-empty' }, h(Icon, { name: 'archive', size: 26 }), h('strong', null, query ? '没有匹配会话' : '等待同步会话'), h('p', null, '启动托管后，实际识别到的会话会出现在这里。'))),
      h('p', { className: 'lf-inbox-scope' }, '同步托管识别到的消息与媒体摘要，原始附件请在微信查看。'));
    const conversation = detail?.conversation, ready = conversation?.id === selected;
    const animatedConversation = React.useRef(null);
    React.useEffect(() => { if (!selected) animatedConversation.current = null; else if (ready && animatedConversation.current !== selected) { animatedConversation.current = selected; const panel = history.current; panel?.querySelector('h2')?.focus({ preventScroll: true }); void animate(panel?.querySelector('.lf-conversation-records'), [{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'translateY(0)' }], 150); } }, [selected, ready]);
    return h('div', { className: 'lf-message-workspace', 'data-rail-open': wide && railOpen },
      h('aside', { className: 'lf-inbox-rail', hidden: !wide || !railOpen, 'aria-label': '会话分类侧栏' }, rail()),
      h('div', { className: 'lf-live-message-panel', hidden: Boolean(selected) }, archive ? h('div', { className: 'lf-inbox-history-empty' }, h(Icon, { name: 'archive', size: 38 }), h('h2', null, '按客户与群聊查看接待记录'), h('p', null, '私聊、群聊、发言人和接待账号分别保存。请选择一个会话查看，无法确认的归属会标为待识别。'), h(Button, { primary: true, onClick: () => setRailOpen(true) }, '选择客户或群聊'), h('small', null, '已识别 ' + (data.counts.all || 0) + ' 个会话 · 原始附件仍在微信中')) : children),
      selected ? h('section', { className: 'lf-conversation-history', ref: history, 'aria-label': '会话历史' },
        h('header', { className: 'lf-conversation-heading' }, h('div', null, h('span', { className: 'lf-eyebrow' }, '会话记录'), h('h2', { tabIndex: -1 }, ready ? conversation.title : '正在读取会话…'), ready ? h('p', null, (platforms[conversation.platform] || conversation.platform) + ' · ' + (kinds[conversation.kind] || kinds.unknown) + ' · 接待账号：' + (conversation.accountLabel || '待识别')) : null), h('div', { className: 'lf-actions' }, h(Button, { disabled: !ready, onClick: edit }, '关联客户'), h(Button, { danger: true, disabled: !ready, onClick: () => removeRecord() }, '删除会话记录'))),
        ready ? h('div', { className: 'lf-conversation-facts' }, h('span', null, '客户：' + (conversation.customerName || (conversation.kind === 'private' ? conversation.title + '（会话昵称）' : '未关联'))), h('span', null, conversation.kind === 'group' ? '群聊：' + conversation.title : '会话：' + conversation.title), h('span', null, '发言人：' + (conversation.senderNames.length ? conversation.senderNames.join('、') : '待识别')), h('span', null, conversation.manuallyClassified ? '分类已人工确认' : conversation.kind === 'unknown' ? '归属待识别' : '分类来自画面识别 · 待核对')) : null,
        h('div', { className: 'lf-conversation-records' }, error ? h('p', { className: 'lf-error', role: 'alert' }, error) : null, ready && detail.hasEarlier ? h(Button, { className: 'lf-history-earlier', onClick: earlier }, '加载更早记录') : null, !ready && loading ? h(SkeletonRows) : ready ? detail.records.map(record => h('article', { key: record.id, className: 'lf-conversation-record' }, h('div', { className: 'lf-conversation-record-meta' }, h('strong', null, record.senderNames.length ? record.senderNames.join('、') : conversation.kind === 'private' ? conversation.title : '发言人待识别'), h('time', null, date(record.occurredAt)), h(Button, { className: 'lf-record-delete', danger: true, 'aria-label': '删除这条记录', onClick: () => removeRecord(record) }, '删除')), h('p', { className: 'lf-history-incoming' }, record.incoming), record.mentionedNames.length ? h('p', { className: 'lf-footnote' }, '消息提及：' + record.mentionedNames.map(name => '@' + name).join(' ')) : null,
          record.draft ? h('div', { className: 'lf-history-reply' }, h('span', null, replyLabels[record.replyState] || replyLabels.draft), h('p', null, record.draft)) : h('span', { className: 'lf-pill muted' }, replyLabels[record.replyState] || replyLabels.no_reply))) : error ? h('p', { className: 'lf-error', role: 'alert' }, error) : null),
        h('footer', { className: 'lf-history-footer' }, h('p', null, runtime.pendingReplyAvailable ? '当前接待有回复待确认，请返回后处理。' : '正在查看历史会话。返回当前接待后，可处理实时消息。'), h(Button, { onClick: () => setSelected(null) }, archive ? '返回会话列表' : '返回当前接待'))) : null,
      !wide && railOpen ? h(Modal, { title: '会话分类', className: 'lf-inbox-dialog', onClose: () => setRailOpen(false) }, rail()) : null,
      editing && ready ? h(Modal, { title: '关联客户与分类', onClose: () => setEditing(false) }, h('p', { className: 'lf-footnote' }, '此处仅整理会话归属，不改变微信实际发送对象。'), h('label', { className: 'lf-field' }, h('span', null, '客户名称'), h('input', { value: customer, maxLength: 200, placeholder: '填写客户或公司名称，也可留空', onChange: event => setCustomer(event.target.value) })), h('label', { className: 'lf-field' }, h('span', null, '会话类型'), h('select', { value: editKind, onChange: event => setEditKind(event.target.value) }, Object.entries(kinds).filter(([key]) => key !== 'all').map(([key, label]) => h('option', { key, value: key }, label)))), editError ? h('p', { className: 'lf-error', role: 'alert' }, editError) : null,
        h('div', { className: 'lf-modal-actions' }, h(Button, { dismiss: true, onClick: () => setEditing(false) }, '取消'), h(Button, { primary: true, onClick: saveLabel }, '保存归属'))) : null);
  };
}
