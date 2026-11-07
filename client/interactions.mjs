import { activeDialog, applyMotionPreference, filterDestinations, getMotionPreference, reducedMotion } from './interaction-core.mjs';

export const destinations = [
  { id: 'chat', label: '消息与回复', description: '查看来信、回复草稿与发送状态', icon: 'chat', keywords: 'chat messages 对话 接待 微信' },
  { id: 'platforms', label: '平台设置', description: '接待范围、群聊规则与平台账户', icon: 'platforms', keywords: '微信 企业微信 QQ WhatsApp 白名单 黑名单' },
  { id: 'agents', label: 'Agent', description: '身份、回复风格与操作示教', icon: 'agent', keywords: '智能体 助手 录屏 训练 技能' },
  { id: 'knowledge', label: '知识库', description: '上传、搜索与管理业务资料', icon: 'book', keywords: 'knowledge 文件 上传 Excel 产品 报价' },
  { id: 'tasks', label: '任务', description: '查看或创建定时任务', icon: 'clock', keywords: '定时 计划 提醒' },
  { id: 'imports', label: '聊天整理', description: '导入与整理会话记录', icon: 'archive', keywords: '历史 记忆 导入 对话' },
  { id: 'reports', label: '运行数据', description: '请求、生成与实际发送记录', icon: 'chart', keywords: '报表 导出 CSV 统计 错误' },
  { id: 'plan', label: '模型与 API', description: '免费模型池与自定义模型连接', icon: 'api', keywords: 'api model key 云端 免费 额度 连接' },
  { id: 'system', label: '设置', description: '账户、动效偏好与版本更新', icon: 'settings', keywords: '版本 账户 更新 动画 减少动效' },
];
export function createInteractionComponents(ui) {
  const { React, h, api, Icon, Button, Modal, ConfirmationHost } = ui;
  function AppearanceSettings() {
    const [preference, setPreference] = React.useState(getMotionPreference);
    return h('article', { className: 'desktop-card lf-settings-card' }, h('div', { className: 'lf-settings-card-heading' }, h('h3', null, '交互与动效'), h('span', null, '此电脑的显示偏好')),
      h('label', { className: 'lf-motion-setting' }, h('span', null, h('strong', null, '界面动效'), h('small', null, '切页和弹窗使用短过渡；也可减少动态效果。')), h('select', { 'aria-label': '界面动效', value: preference, onChange: event => { const value = event.target.value; setPreference(value); applyMotionPreference(value); } }, h('option', { value: 'system' }, '跟随系统'), h('option', { value: 'reduced' }, '减少动态效果'))),
      h('p', { className: 'lf-settings-note' }, 'Ctrl + K 快速跳转 · Alt + 1–9 切换页面 · Esc 关闭弹窗'));
  }
  function InteractionToolbar({ section }) {
    const [open, setOpen] = React.useState(false), [query, setQuery] = React.useState(''), [index, setIndex] = React.useState(0), [error, setError] = React.useState('');
    const state = React.useRef({ open, section }); state.current = { open, section };
    const id = React.useId().replaceAll(':', ''), options = filterDestinations(destinations, query);
    const navigate = async target => { setError(''); window.dispatchEvent(new CustomEvent('lf:focus-page')); try { await api.openSettings(target); } catch (failure) { setError(failure.message || '页面打开失败，请重试。'); } };
    React.useEffect(() => {
      applyMotionPreference();
      const media = matchMedia('(prefers-reduced-motion: reduce)'), update = () => applyMotionPreference();
      const keydown = event => {
        if (event.isComposing || event.repeat) return;
        if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k') {
          if (activeDialog() && !state.current.open) return;
          event.preventDefault(); if (!state.current.open) { setQuery(''); setIndex(0); setOpen(true); }
        }
        if (event.altKey && !event.ctrlKey && !event.metaKey && /^[1-9]$/.test(event.key) && !activeDialog()) { event.preventDefault(); void navigate(destinations[Number(event.key) - 1].id); }
      };
      const nav = document.querySelector('.settings-nav');
      const navigationKeys = event => {
        if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key) || event.target.tagName !== 'BUTTON') return;
        const buttons = [...nav.querySelectorAll(':scope > button')], selected = buttons.indexOf(event.target);
        if (selected < 0) return; event.preventDefault();
        buttons[event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (selected + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length].focus();
      };
      const fromFrame = event => {
        const frame = document.querySelector('.lf-model-iframe');
        let origin = ''; try { origin = new URL(frame?.src || '', window.location.href).origin; } catch {}
        if (event.source !== frame?.contentWindow || !origin || event.origin !== origin || event.data?.type !== 'lf:shortcut') return;
        if (event.data.command === 'palette' && !activeDialog()) { setQuery(''); setIndex(0); setOpen(true); }
      };
      const errorFeedback = event => setError(String(event.detail || '操作未完成，请重试。'));
      const motionChanged = () => {
        const frame = document.querySelector('.lf-model-iframe'); if (!frame) return;
        let origin = ''; try { origin = new URL(frame.src, window.location.href).origin; } catch {}
        if (origin) frame.contentWindow?.postMessage({ type: 'lf:motion', reduced: reducedMotion() }, origin);
      };
      document.addEventListener('keydown', keydown); nav?.addEventListener('keydown', navigationKeys); window.addEventListener('message', fromFrame); media.addEventListener('change', update); window.addEventListener('lf:action-error', errorFeedback);
      window.addEventListener('lf:motion-change', motionChanged);
      return () => { document.removeEventListener('keydown', keydown); nav?.removeEventListener('keydown', navigationKeys); window.removeEventListener('message', fromFrame); media.removeEventListener('change', update); window.removeEventListener('lf:action-error', errorFeedback); window.removeEventListener('lf:motion-change', motionChanged); };
    }, []);
    React.useLayoutEffect(() => {
      const nav = document.querySelector('.settings-nav'), indicator = nav?.querySelector('.lf-nav-indicator');
      const update = () => { const current = nav?.querySelector('[aria-current="page"]'); if (!current || !indicator) return; indicator.style.height = current.offsetHeight + 'px'; indicator.style.transform = 'translateY(' + current.offsetTop + 'px)'; indicator.style.opacity = '1'; };
      update(); const observer = new ResizeObserver(update); if (nav) observer.observe(nav); return () => observer.disconnect();
    }, [section]);
    React.useEffect(() => { if (!error) return; const timer = setTimeout(() => setError(''), 6000); return () => clearTimeout(timer); }, [error]);
    React.useEffect(() => { if (open) document.getElementById(id + '-option-' + index)?.scrollIntoView({ block: 'nearest' }); }, [index, open, query]);
    function searchKey(event) {
      if (event.isComposing) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setIndex(current => options.length ? (current + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length : 0); }
      if (event.key === 'Enter' && options[index]) { event.preventDefault(); document.getElementById(id + '-option-' + index)?.click(); }
    }
    return h(React.Fragment, null,
      h(Button, { className: 'lf-command-trigger', onClick: () => { setQuery(''); setIndex(0); setOpen(true); }, 'aria-label': '快速跳转', title: '快速跳转（Ctrl + K）' }, h(Icon, { name: 'search', size: 16 }), h('span', null, '快速跳转'), h('kbd', null, 'Ctrl K')),
      h(ConfirmationHost), error ? h('div', { className: 'lf-global-feedback lf-error', role: 'alert' }, error) : null,
      open ? h(Modal, { title: '快速跳转', className: 'lf-command-dialog', onClose: () => setOpen(false), initialFocus: 'input' },
        h('label', { className: 'lf-command-search' }, h(Icon, { name: 'search', size: 20 }), h('input', { value: query, onChange: event => { setQuery(event.target.value); setIndex(0); }, onKeyDown: searchKey, placeholder: '搜索页面，例如“模型”或“知识库”', 'aria-label': '搜索页面', role: 'combobox', 'aria-expanded': true, 'aria-autocomplete': 'list', 'aria-controls': id + '-list', 'aria-activedescendant': options[index] ? id + '-option-' + index : undefined, autoComplete: 'off' })),
        h('div', { className: 'lf-command-results', role: 'listbox', id: id + '-list', 'aria-label': '匹配页面' }, options.length ? options.map((item, itemIndex) => h(Button, { dismiss: true, role: 'option', tabIndex: -1, id: id + '-option-' + itemIndex, key: item.id, 'aria-selected': itemIndex === index, onPointerMove: () => setIndex(itemIndex), onClick: () => { setOpen(false); return navigate(item.id); } }, h(Icon, { name: item.icon, size: 20 }), h('span', null, h('strong', null, item.label), h('small', null, item.description)), h('kbd', null, 'Alt ' + (destinations.indexOf(item) + 1)))) : h('div', { className: 'lf-empty compact' }, '没有匹配页面，试试“模型”或“知识库”。')),
        h('p', { className: 'lf-command-help' }, '↑ ↓ 选择', h('span', null, 'Enter 打开'), h('span', null, 'Esc 关闭'))) : null);
  }
  return { InteractionToolbar, AppearanceSettings };
}
