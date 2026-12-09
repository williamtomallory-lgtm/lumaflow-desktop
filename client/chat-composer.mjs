import { chatGlyph } from './chat-message.mjs';

export function createChatComposer({ React, h, request, api, Icon }) {
  const { useRef, useState, useEffect, useLayoutEffect } = React;
  const glyph = (name, size) => chatGlyph(h, name, size);
  const label = provider => provider.id === 'freellmapi-gateway' ? '云端自动择优' :
    provider.name.replace(/^Our Free Model\s*[·-]\s*/i, '');
  return function ChatComposer({
    isActive, busy, draft, setDraft, attachments, remove, providers, model, setModel,
    input, onSubmit, pick, pickFolder, openLibrary, openOrder, upload, feedback, generating, stopping, stop,
  }) {
    const add = useRef(null), choose = useRef(null), menu = useRef(null), form = useRef(null);
    const dictating = useRef(false), dragDepth = useRef(0);
    const [open, setOpen] = useState(''), [drag, setDrag] = useState(false), [starting, setStarting] = useState(false);
    const current = providers.find(provider => provider.id === model);
    const groups = [
      { name: '免密钥', items: providers.filter(p => p.anonymous) },
      { name: '已配置的在线模型', label: '在线 API', items: providers.filter(p => !p.anonymous && p.source === 'online') },
      { name: '本地模型', items: providers.filter(p => p.source === 'local') },
    ];
    const grouped = new Map();
    for (const file of attachments) {
      const folder = file.relativePath?.split('/')[0];
      const key = folder ? 'folder:' + folder : file.id;
      const group = grouped.get(key) || { title: folder || file.name, folder, files: [] };
      group.files.push(file);
      grouped.set(key, group);
    }

    function close(focus) {
      setOpen('');
      if (focus) (open === 'models' ? choose : add).current?.focus();
    }
    useEffect(() => { if (!isActive || busy) setOpen(''); }, [isActive, busy]);
    useLayoutEffect(() => {
      if (!open) return;
      const panel = menu.current, anchor = (open === 'models' ? choose : add).current;
      function position() {
        const rect = anchor.getBoundingClientRect();
        const bounds = form.current.closest('.lc-body').getBoundingClientRect();
        const width = Math.min(open === 'models' ? 350 : 376, bounds.width - 16, innerWidth - 16);
        const start = open === 'models' ? rect.right - width : rect.left;
        const above = rect.top - 12, below = innerHeight - rect.bottom - 12;
        const up = above >= Math.min(panel.scrollHeight + 2, 370) || above > below;
        Object.assign(panel.style, {
          width: width + 'px', left: Math.max(bounds.left + 6, Math.min(start, bounds.right - width - 6)) + 'px',
          maxHeight: Math.max(90, Math.min(370, up ? above : below)) + 'px',
          top: up ? 'auto' : rect.bottom + 6 + 'px', bottom: up ? innerHeight - rect.top + 6 + 'px' : 'auto',
        });
      }
      panel.showPopover();
      position();
      (panel.querySelector('[aria-checked=true]') || panel.querySelector('button:not(:disabled)'))?.focus({ preventScroll: true });
      const outside = event => { if (!panel.contains(event.target) && !anchor.contains(event.target)) close(false); };
      document.addEventListener('pointerdown', outside, true);
      window.addEventListener('resize', position);
      return () => {
        panel.hidePopover();
        document.removeEventListener('pointerdown', outside, true);
        window.removeEventListener('resize', position);
      };
    }, [open]);

    async function voice() {
      if (busy || dictating.current) return;
      close(false);
      input.current?.focus();
      dictating.current = true;
      setStarting(true);
      try { await request('/local/chats/voice-input', 'POST', {}); }
      catch (error) { feedback(error.message || '请点击输入框，再按 Windows + H 开始语音输入。'); }
      finally { dictating.current = false; setStarting(false); }
    }
    function keyMenu(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close(true);
        return;
      }
      if (event.key === 'Tab') { close(true); return; }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const items = Array.from(menu.current.querySelectorAll('button:not([disabled])'));
      const index = items.indexOf(document.activeElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 :
        (index + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
      items[next]?.focus();
    }
    const iconButton = (title, click, child, props = {}) => h('button', {
      type: 'button', className: 'lc-toolicon', 'aria-label': title, title, onClick: click, disabled: busy, ...props,
    }, child);
    const menuAction = (name, title, description, handler) => h('button', {
      type: 'button', role: 'menuitem', onClick: () => { close(false); handler(); },
    }, h('span', { className: 'lc-add-glyph' }, glyph(name, 19)),
    h('span', { className: 'lc-add-copy' }, h('strong', null, title), h('small', null, description)));
    const accepts = event => !busy && event.dataTransfer.types.includes('Files');

    return h('form', { ref: form, className: 'lc-form', 'data-drag': drag, onSubmit: event => { event.preventDefault(); onSubmit(); },
      onDragEnter: event => { if (accepts(event)) { event.preventDefault(); dragDepth.current++; setDrag(true); } },
      onDragOver: event => { if (accepts(event)) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; } },
      onDragLeave: event => { if (accepts(event) && --dragDepth.current <= 0) { dragDepth.current = 0; setDrag(false); } },
      onDrop: event => {
        if (event.dataTransfer.types.includes('Files')) event.preventDefault();
        setDrag(false); dragDepth.current = 0;
        if (accepts(event)) upload(event.dataTransfer.files);
      },
      onPaste: event => {
        const files = Array.from(event.clipboardData.files);
        if (busy || !files.length) return;
        event.preventDefault();
        upload(files.map(file => file.name && /\.[a-z0-9]+$/i.test(file.name) ? file :
          new File([file], '粘贴图片-' + Date.now() + '.' + (file.type.split('/')[1] || 'png'), { type: file.type })));
      },
    },
    attachments.length ? h('div', { className: 'lc-chips' }, Array.from(grouped, ([key, { title, folder, files }]) =>
      h('span', { className: 'lc-attachment', key, 'data-image': !folder && Boolean(files[0].thumbnail) },
        folder ? glyph('folder', 17) : files[0].thumbnail ? h('img', { src: files[0].thumbnail, alt: '' }) : h(Icon, { name: 'book', size: 17 }),
        h('span', { title: folder ? files.map(file => file.relativePath).join('\n') : title }, title + (folder ? ' · ' + files.length + ' 个文件' : '')),
        iconButton('移除 ' + title, () => remove(files.map(file => file.id)), glyph('close', 18))))) : null,
    h('textarea', { ref: input, rows: 2, value: draft, maxLength: 16000, disabled: busy,
      placeholder: drag ? '松开以添加文件' : '给 LumaFlow 发消息',
      'aria-label': '聊天消息', onChange: event => setDraft(event.target.value),
      onKeyDown: event => {
        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
          event.preventDefault();
          if (!event.repeat) onSubmit();
        }
      },
    }),
    current?.anonymous ? h('div', { className: 'lc-mode-hint' }, attachments.length
      ? '附件会在本机提取文字，再发送给 Inferway。' : '本轮消息将发送给 Inferway。') : null,
    h('div', { className: 'lc-tools' },
      iconButton('添加附件', () => setOpen(open === 'add' ? '' : 'add'), glyph('plus', 21), {
        ref: add, title: '添加附件', 'aria-haspopup': 'menu', 'aria-expanded': open === 'add',
      }),
      h('button', { type: 'button', className: 'lc-model-trigger', ref: choose, disabled: busy,
        title: current ? current.name + ' / ' + current.model : '选择聊天模型',
        'aria-label': '选择聊天模型', 'aria-haspopup': 'menu', 'aria-expanded': open === 'models',
        onClick: () => setOpen(open === 'models' ? '' : 'models'),
      }, h('span', null, current ? label(current) : '选择模型'), glyph('down', 15)),
      iconButton('语音输入 · Windows 在线语音识别', voice, glyph('mic', 20), { disabled: busy || starting, 'aria-busy': starting }),
      generating ? h('button', { type: 'button', className: 'lc-send lc-stop', disabled: stopping, title: '停止生成', 'aria-label': '停止生成', onClick: stop }, glyph('stop'))
        : h('button', { type: 'submit', className: 'lc-send', disabled: busy || !current || (!draft.trim() && !attachments.length),
          title: '发送', 'aria-label': '发送' }, glyph('up', 20))),
    open ? h('div', { key: open, ref: menu, popover: 'manual', role: 'menu',
      'aria-label': open === 'add' ? '添加附件' : '聊天模型',
      className: 'lc-composer-menu' + (open === 'add' ? ' lc-add-menu' : ''), onKeyDown: keyMenu,
    }, open === 'add' ? h(React.Fragment, null,
      menuAction('doc', '开订单', '打开购物车，选款并生成订单', openOrder),
      menuAction('paperclip', '选择文件', '附加电脑上的文档或图片', pick),
      menuAction('folder', '选择文件夹', '读取文件夹及其子目录', pickFolder),
      menuAction('library', '从文件库选择', '使用已导入的文件', openLibrary)
    ) : h(React.Fragment, null,
      groups.filter(group => group.items.length).map(group =>
        h('div', { key: group.name, role: 'group', 'aria-label': group.label || group.name, className: 'lc-model-group' },
          h('p', null, group.name),
          group.items.map(provider => {
            const description = [
              provider.anonymous ? 'Inferway' : '',
              provider.freePromotion ? '免费额度' : '',
              provider.contextTokens ? '服务商上下文 ' + new Intl.NumberFormat('zh-CN').format(provider.contextTokens / 10000) + ' 万 token' : '',
              provider.needsKey ? '需 API Key' : '',
              provider.research ? '支持公开网页检索' : '',
            ].filter(Boolean).join(' · ');
            return h('button', {
            key: provider.id, type: 'button', role: 'menuitemradio', 'aria-checked': provider.id === model, disabled: provider.needsKey,
            title: provider.needsKey ? '请在模型与 API 中填写 API Key' : provider.model,
            onClick: () => { setModel(provider.id); close(false); input.current?.focus(); },
            }, h('span', { className: 'lc-model-info' }, h('strong', null, label(provider)),
              description ? h('small', null, description) : null), provider.id === model ? glyph('check') : null);
          }))),
      h('button', { type: 'button', role: 'menuitem', onClick: () => { close(false); api.openSettings('plan'); } },
        h(Icon, { name: 'settings', size: 18 }), h('span', null, '管理模型与 API')))) : null);
  };
}
