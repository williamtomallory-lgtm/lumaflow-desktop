export function createReceptionMessages(ui) {
  const { React, h, Button, request, api, confirmAction, ReplyReference } = ui;
  const labels = { generating: '准备回复', awaitingConfirmation: '待确认', sending: '发送中', sent: '已发送', discarded: '草稿已作废', failed: '发送失败', partiallySent: '部分发送', skipped: '无需回复' };
  const time = value => { const date = new Date(value); return Number.isNaN(+date) ? '' : date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }); };
  const phases = {
    starting: { title: '正在准备接管', index: 0 },
    scanning: { title: '准备就绪，等待新来信', index: 0, monitoring: true },
    selecting: { title: '正在读取新消息', index: 1 },
    deciding: { title: '正在思考回复', index: 2 },
    executing: { title: '正在发送并确认', index: 3 }
  };
  function Glyph({ name, size = 16 }) {
    const paths = { more: 'M5 12h.01M12 12h.01M19 12h.01', check: 'm5 12 4 4L19 6', close: 'm6 6 12 12M6 18 18 6', trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5', select: 'M9 4H4v5M15 4h5v5M4 15v5h5M20 15v5h-5M8 12l3 3 5-6', copy: 'M9 9h11v11H9zM15 9V4H4v11h5', person: 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M5 21v-3a7 7 0 0 1 14 0v3', plane: 'm3 10 18-7-7 18-3-8-8-3Zm8 3L21 3' };
    return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: name === 'more' ? 3 : 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: paths[name], ...(name === 'check' ? { pathLength: 24 } : {}) }));
  }
  function AgentGenerationStatus({ state }) {
    const phase = state?.phase, copy = phases[phase];
    const active = Boolean(copy && (phase === 'starting' || state?.isRunning === true) && !state?.pendingReplyAvailable), monitoring = copy?.monitoring === true;
    const [elapsed, setElapsed] = React.useState(0), statusRef = React.useRef(null);
    React.useEffect(() => {
      if (!active) { setElapsed(0); return; }
      setElapsed(0);
      const started = Date.now(), node = statusRef.current;
      let inView = true;
      const update = () => { if (node) node.dataset.motionPaused = String(document.hidden || !inView); if (!document.hidden) setElapsed(Math.floor((Date.now() - started) / 1000)); };
      const observer = new IntersectionObserver(entries => { inView = entries[0]?.isIntersecting !== false; update(); });
      if (node) observer.observe(node);
      const timer = monitoring ? undefined : setInterval(update, 1000);
      document.addEventListener('visibilitychange', update);
      return () => { clearInterval(timer); observer.disconnect(); document.removeEventListener('visibilitychange', update); };
    }, [active, monitoring]);
    if (!active) return null;
    return h('section', { ref: statusRef, className: 'lf-agent-generation-status', role: 'status', 'aria-live': 'polite', 'aria-busy': !monitoring, 'data-agent-phase': phase },
      h('span', { className: 'lf-agent-mark', 'aria-hidden': true }, h(Glyph, { name: 'plane', size: 20 })),
      h('div', { className: 'lf-agent-generation-body' },
        h('div', { className: 'lf-agent-generation-byline' }, h('strong', null, 'LumaFlow'), h('span', { className: 'lf-agent-elapsed', 'aria-hidden': true }, monitoring ? '持续监听' : elapsed ? '已用 ' + elapsed + ' 秒' : '正在处理')),
        h('div', { className: 'lf-agent-thinking-line', key: phase }, h('span', { className: 'lf-agent-generation-indicator', 'aria-hidden': true }, h('i')), h('span', null, copy.title)),
        phase === 'deciding' ? h('div', { className: 'lf-reply-skeleton', 'aria-hidden': true }, h('i'), h('i')) : null,
        h('ol', { className: 'lf-agent-steps', 'aria-label': '消息处理进度' }, ['准备', '读取', '思考', '发送'].map((title, index) => h('li', { key: title, 'data-stage': index < copy.index ? 'done' : index === copy.index ? 'current' : 'waiting', 'aria-current': index === copy.index ? 'step' : undefined },
          h('span', { className: 'lf-agent-step-symbol', 'aria-hidden': true }, index < copy.index ? h(Glyph, { name: 'check', size: 12 }) : h('i')),
          h('span', null, title))))));
  }
  function useReplyReveal(entry) {
    const total = (entry.contents || []).reduce((sum, content) => sum + (content.kind === 'text' ? (content.text || '').length : 0), 0);
    const fresh = React.useRef(!matchMedia('(prefers-reduced-motion: reduce)').matches && document.documentElement.dataset.lfMotion !== 'reduced' && Date.now() - Date.parse(entry.createdAt) < 15000 && ['generating', 'sending', 'awaitingConfirmation'].includes(entry.status));
    const [visible, setVisible] = React.useState(() => fresh.current ? Math.min(12, total) : total);
    React.useEffect(() => {
      const media = matchMedia('(prefers-reduced-motion: reduce)');
      if (!fresh.current || media.matches || document.documentElement.dataset.lfMotion === 'reduced') { setVisible(total); return; }
      const started = performance.now(), duration = Math.min(850, Math.max(240, total * 3));
      let frame;
      const finish = () => { cancelAnimationFrame(frame); setVisible(total); };
      const tick = now => {
        const progress = Math.min(1, (now - started) / duration);
        setVisible(Math.max(12, Math.ceil(total * progress)));
        if (progress < 1 && !document.hidden) frame = requestAnimationFrame(tick); else finish();
      };
      frame = requestAnimationFrame(tick);
      media.addEventListener('change', finish);
      return () => { cancelAnimationFrame(frame); media.removeEventListener('change', finish); };
    }, [entry.id, total]);
    let remaining = visible;
    return { revealing: visible < total, contents: (entry.contents || []).map(content => {
      if (content.kind !== 'text') return content;
      const text = (content.text || '').slice(0, Math.max(0, remaining)); remaining -= (content.text || '').length;
      return { ...content, text };
    }) };
  }
  function ReceptionTimeline({ entries, renderContents }) {
    const [selecting, setSelecting] = React.useState(false), [selected, setSelected] = React.useState([]);
    const [busy, setBusy] = React.useState(false), [error, setError] = React.useState('');
    const container = React.useRef(null);
    const keyOf = (entry, part) => entry.id + ':' + part;
    React.useEffect(() => {
      const close = event => { for (const menu of container.current?.querySelectorAll('.lf-message-menu[open]') || []) if (event.type === 'keydown' ? event.key === 'Escape' : !menu.contains(event.target)) { menu.open = false; if (event.type === 'keydown') menu.querySelector('summary')?.focus(); } };
      document.addEventListener('pointerdown', close); document.addEventListener('keydown', close);
      return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close); };
    }, []);
    const valid = selected.filter(key => entries.some(entry => ['incoming', 'reply'].some(part => key === keyOf(entry, part) && !(part === 'incoming' ? entry.hiddenIncoming : entry.hiddenReply || !entry.contents?.length))));
    async function remove(parts, batch = false) {
      if (!parts.length || busy) return;
      if (parts.some(({ entry }) => ['generating', 'sending'].includes(entry.status))) { setError('选中的消息正在处理，请完成后再删除。'); return; }
      if (!await confirmAction({ title: batch ? '删除选中的消息' : '删除这条消息', description: '删除后将从本机消息列表、会话历史和每日记录中移除。', confirmLabel: '删除消息' })) return;
      setBusy(true); setError('');
      try {
        for (const { entry, part } of parts) {
          await request('/local/inbox/message', 'DELETE', { requestId: entry.serverRequestId || entry.id, part });
          await api.command({ type: 'deleteHistoryMessage', entryID: entry.id, part });
        }
        setSelected(current => current.filter(key => !parts.some(({ entry, part }) => key === keyOf(entry, part))));
        if (batch) setSelecting(false);
        window.dispatchEvent(new CustomEvent('lf:inbox-changed'));
      } catch (failure) { setError(failure.message || '删除失败，请重试。'); }
      finally { setBusy(false); }
    }
    const controls = { selecting, selected: valid, busy, keyOf, remove,
      select(entry, part) { setSelecting(true); const key = keyOf(entry, part); setSelected(current => current.includes(key) ? current.filter(item => item !== key) : [...current, key]); },
      async copy(entry, part) { try { const text = part === 'incoming' ? entry.incomingMessage : entry.contents.filter(content => content.kind === 'text').map(content => content.text).join('\n'); await navigator.clipboard.writeText(text || ''); } catch { setError('复制失败，请选择消息文字后复制。'); } }
    };
    return h('div', { className: 'lf-reception-thread' + (selecting ? ' is-selecting' : ''), ref: container },
      selecting ? h('div', { className: 'lf-message-selection-bar', role: 'toolbar', 'aria-label': '消息删除操作' },
        h('span', null, '已选 ' + valid.length + ' 条'),
        h(Button, { className: 'lf-selection-delete', danger: true, disabled: busy || !valid.length, onClick: () => remove(entries.flatMap(entry => ['incoming', 'reply'].filter(part => valid.includes(keyOf(entry, part))).map(part => ({ entry, part }))), true) }, h(Glyph, { name: 'trash' }), '删除'),
        h('button', { type: 'button', className: 'lf-selection-close', 'aria-label': '退出选择', disabled: busy, onClick: () => { setSelecting(false); setSelected([]); } }, h(Glyph, { name: 'close' }))) : null,
      error ? h('p', { className: 'lf-error', role: 'alert' }, error) : null,
      entries.some(entry => !entry.hiddenIncoming || (!entry.hiddenReply && entry.contents?.length))
        ? entries.map(entry => h(ReceptionMessageCard, { key: entry.id, entry, controls, renderContents }))
        : h('div', { className: 'lf-thread-empty', role: 'status' }, h('strong', null, '消息已清空'), h('p', null, '托管期间识别到的新来信会显示在这里。')));
  }
  function ReceptionMessageCard({ entry, controls, renderContents }) {
    const reveal = useReplyReveal(entry);
    if (!controls) return h(ReceptionTimeline, { entries: [entry], renderContents });
    const busy = controls.busy || ['generating', 'sending'].includes(entry.status);
    const selected = part => controls.selected.includes(controls.keyOf(entry, part));
    const selection = part => controls.selecting ? h('label', { className: 'lf-message-select' }, h('input', { type: 'checkbox', checked: selected(part), disabled: busy, 'aria-label': part === 'incoming' ? '选择这条来信' : '选择这条回复', onChange: () => controls.select(entry, part) })) : null;
    const menu = part => h('details', { className: 'lf-message-menu', onBlur: event => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; } },
      h('summary', { 'aria-label': part === 'incoming' ? '来信操作' : '回复操作', title: '消息操作' }, h(Glyph, { name: 'more' })),
      h('div', { className: 'lf-message-menu-items' },
        h('button', { type: 'button', onClick: event => { event.currentTarget.closest('details').open = false; void controls.copy(entry, part); } }, h(Glyph, { name: 'copy' }), '复制'),
        h('button', { type: 'button', disabled: busy, onClick: event => { event.currentTarget.closest('details').open = false; controls.select(entry, part); } }, h(Glyph, { name: 'select' }), '选择消息'),
        h('button', { type: 'button', disabled: busy, className: 'lf-menu-danger', 'aria-label': part === 'incoming' ? '删除这条来信' : '删除这条回复', onClick: event => { event.currentTarget.closest('details').open = false; void controls.remove([{ entry, part }]); } }, h(Glyph, { name: 'trash' }), '删除')));
    if (entry.hiddenIncoming && (entry.hiddenReply || !entry.contents?.length)) return null;
    return h('article', { className: 'exchange-card', 'data-message-id': entry.id },
      !entry.hiddenIncoming ? h('div', { className: 'incoming-row' + (selected('incoming') ? ' is-selected' : '') },
        h('span', { className: 'timeline-avatar', 'aria-hidden': true }, h(Glyph, { name: 'person', size: 18 })),
        h('div', { className: 'incoming-stack', id: 'lf-incoming-' + entry.id },
          h('div', { className: 'entry-meta' }, h('strong', null, entry.conversation), h('time', null, time(entry.createdAt)), selection('incoming'), menu('incoming')),
          h('div', { className: 'incoming-message-list' }, (entry.incomingMessages?.length ? entry.incomingMessages : [{ id: entry.id + '-incoming', text: entry.incomingMessage }]).map(message => h('div', { className: 'incoming-message-row', key: message.id }, h('p', { className: 'incoming-bubble' }, message.text), message.time ? h('time', null, message.time) : null))))) : null,
      !entry.hiddenReply && entry.contents?.length ? h('div', { className: 'outgoing-row status-' + entry.status + (selected('reply') ? ' is-selected' : '') },
        h('div', { className: 'outgoing-stack' },
          h('div', { className: 'outgoing-meta' }, h('time', null, time(entry.createdAt)), h('span', { className: 'reply-delivery-label' }, labels[entry.status] || '待处理'), selection('reply'), menu('reply')),
          h('div', { className: 'outgoing-bubble' }, !entry.hiddenIncoming && ReplyReference ? h(ReplyReference, { entry }) : null,
            h('div', { className: 'lf-reply-content' + (reveal.revealing ? ' is-revealing' : ''), 'aria-busy': reveal.revealing },
              renderContents ? renderContents(reveal.contents) : reveal.contents.map((content, index) => h('p', { key: index }, content.kind === 'text' ? content.text : content.fileName || '附件'))),
            entry.statusReason ? h('p', { className: 'lf-draft-reason', role: 'note' }, entry.statusReason) : entry.status === 'discarded' ? h('p', { className: 'lf-draft-reason' }, '这条旧草稿未发送。') : null))) : null);
  }
  return { ReceptionTimeline, ReceptionMessageCard, AgentGenerationStatus };
}
