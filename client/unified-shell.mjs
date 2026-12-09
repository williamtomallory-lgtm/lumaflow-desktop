import release from '../release.mjs';
import { animate, reducedMotion } from './interaction-core.mjs';

import {createAssistantChat} from './assistant-chat.mjs';
import { chatGlyph } from './chat-message.mjs';
export function createUnifiedComponents(ui) {
  const AssistantChat=createAssistantChat(ui);
  const { React, h, api, unwrap, Button, Icon, InteractionToolbar, AppearanceSettings, BackgroundTrigger, BackgroundSettings, RecognitionTrigger, WechatWindowTrigger, RuntimeLogScreenTrigger, useBackground } = ui;
  const labels = { assistantChat:'Chat', productCatalog: '产品库', chat: '消息与回复', platforms: '平台设置', agents: 'Agent', knowledge: '知识库', tasks: '任务', imports: '聊天整理', reports: '运行数据', plan: '模型与 API', system: '设置' };
  const platforms = { wechat: '微信', wecom: '企业微信', qq: 'QQ', whatsapp: 'WhatsApp' };
  function SidebarBrand() {
    return h('div', { className: 'lf-sidebar-brand' }, h('img', { src: new URL('../lumaflow-wordmark.svg', import.meta.url).href, alt: 'LumaFlow' }), h('div', { className: 'lf-brand-caption' }, h('span', null, '微信接待工作空间'), h('span', { className: 'lf-brand-version' }, release.label)));
  }
  function WorkspaceTools() {
    const ref = React.useRef(null), [open, setOpen] = React.useState(false);
    React.useEffect(() => {
      const close = event => {
        if (!ref.current?.open) return;
        if (event.type === 'pointerdown' && !ref.current.contains(event.target)) ref.current.open = false;
        if (event.type === 'keydown' && event.key === 'Escape' && !document.querySelector('[aria-modal="true"]')) { ref.current.open = false; ref.current.querySelector('summary').focus(); }
      };
      document.addEventListener('pointerdown', close); document.addEventListener('keydown', close);
      return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close); };
    }, []);
    return h('details', { ref, className: 'lf-workspace-tools', onToggle: event => setOpen(event.currentTarget.open) },
      h('summary', { className: 'lf-tools-trigger', 'aria-expanded': open }, h(Icon, { name: 'settings', size: 18 }), h('span', null, '工作工具')),
      h('div', { className: 'lf-tools-popover', onClick: event => { if (event.target.closest('button')) { ref.current.open = false; ref.current.querySelector('summary').focus({ preventScroll: true }); } } },
        h(RuntimeLogScreenTrigger), h(RecognitionTrigger), h(WechatWindowTrigger)));
  }
  function useWorkspaceLayout(section) {
    const [layout, setLayout] = React.useState(() => ({ home: section === 'chat', main: true, rail: 'closed' }));
    const [wide, setWide] = React.useState(() => matchMedia('(min-width: 1180px)').matches);
    React.useEffect(() => {
      const media = matchMedia('(min-width: 1180px)');
      const resize = () => setWide(media.matches);
      media.addEventListener('change', resize);
      return () => media.removeEventListener('change', resize);
    }, []);
    const railVisible = layout.rail === 'open' || (layout.rail === 'auto' && wide);
    return {
      ...layout, wide, railVisible,
      enter(section) {
        const focused = section === 'chat' || section === 'assistantChat';
        setLayout({ home: false, main: !focused, rail: focused ? 'auto' : 'closed' });
      },
      goHome: () => setLayout({ home: true, main: true, rail: 'closed' }),
      toggleMain: () => setLayout(previous => ({ ...previous, main: !previous.main })),
      setRail: rail => setLayout(previous => ({ ...previous, rail })),
      toggleRail: () => setLayout(previous => ({ ...previous, rail: railVisible ? 'closed' : 'open' })),
    };
  }
  function WorkspaceHeader({ section, runtime, onChat, onHome, layout }) {
    const { state: background } = useBackground();
    const navToggle = React.useRef(null);
    React.useLayoutEffect(() => {
      if (!layout.main && (!document.activeElement || document.activeElement === document.body)) {
        navToggle.current?.focus({ preventScroll: true });
      }
    }, [layout.main]);
    const state = !runtime?.ready ? '正在读取状态' : runtime.error ? '需要处理' : runtime.running ? runtime.pending ? '有回复待确认' : '正在运行' : '未启动';
    const toggleLabel = layout.main ? '收起工作空间侧栏' : '展开工作空间侧栏';
    return h('header', { className: 'lf-workspace-header' }, h('div', { className: 'lf-breadcrumb' },
      h('button', { type: 'button', ref: navToggle, className: 'lf-workspace-nav-toggle', onClick: layout.toggleMain,
        'aria-expanded': layout.main, 'aria-controls': 'lf-workspace-nav', 'aria-label': toggleLabel, title: toggleLabel }, chatGlyph(h, 'panel', 18)),
      h('button', { type: 'button', className: 'lf-workspace-home', onClick: onHome, title: '返回工作空间首页' }, '工作空间'),
      h('i', { 'aria-hidden': true }, '/'), h('strong', null, layout.home ? '首页' : labels[section] || '工作台')),
      h('div', { className: 'lf-header-actions' }, h(InteractionToolbar, { section }), section === 'chat' ? h(Button, { className: 'lf-inbox-trigger', 'aria-label': '对话记录', 'aria-expanded': layout.railVisible, title: layout.railVisible ? '收起对话记录' : '展开对话记录', onClick: layout.toggleRail }, h(Icon, { name: 'chat', size: 17 }), h('span', null, '对话记录')) : null, section === 'imports' ? h(Button, { className: 'lf-inbox-trigger', 'aria-label': '会话分类', title: '按客户与群聊查看消息', onClick: () => window.dispatchEvent(new CustomEvent('lf:inbox-toggle', { detail: { page: section } })) }, h(Icon, { name: 'archive', size: 17 }), h('span', null, '会话分类')) : null,
        h(WorkspaceTools), h(BackgroundTrigger),
        h('span', { className: 'lf-runtime-chip ' + (runtime?.running ? 'running' : '') + (runtime?.error ? ' error' : ''), title: '窗口检测与托管运行分别记录；已打开不代表已登录或已启动托管。' }, h('i'), (platforms[runtime?.platform] || '微信') + ' · ' + (background?.connection?.label || '检测中'), h('b', { className: 'lf-hosting-state' }, state)),
        section !== 'chat' ? h(Button, { onClick: onChat }, runtime?.pending ? '查看待确认回复' : '返回消息') : null));
  }
  function PersistentPages({ section, runtimePage, children, layout }) {
    const pages = React.useRef(new Map()), container = React.useRef(null), scroll = React.useRef(new Map()), focus = React.useRef(new Map()), focusRequested = React.useRef(false);
    React.useEffect(() => { const request = () => { focusRequested.current = true; }; window.addEventListener('lf:focus-page', request); return () => window.removeEventListener('lf:focus-page', request); }, []);
    React.useLayoutEffect(() => {
      const page = container.current?.querySelector('.lf-unified-page:not([hidden])'); if (!page) return;
      page.scrollTop = scroll.current.get(section) || 0;
      container.current.dataset.scrolled = String(page.scrollTop > 8);
      void animate(page, [{ opacity: .65 }, { opacity: 1 }], 150);
      if (focusRequested.current) { focusRequested.current = false; const saved = focus.current.get(section), target = saved?.isConnected && !saved.closest('[hidden]') ? saved : page.querySelector('h2') || page; if (!target.hasAttribute('tabindex') && !target.matches('button,input,select,textarea,a[href]')) target.tabIndex = -1; target.focus({ preventScroll: true }); }
    }, [section]);
    const isReception = section === 'chat';
    const activePage = section === 'productCatalog' ? 'assistantChat' : section;
    if (!isReception) pages.current.set(activePage, activePage === 'assistantChat' ? h(AssistantChat) : children);
    return h('div', { className: 'lf-unified-pages', ref: container, onScrollCapture: event => { const page = event.target; if (page.classList?.contains('lf-unified-page') && !page.hidden) { scroll.current.set(section, page.scrollTop); container.current.dataset.scrolled = String(page.scrollTop > 8); } }, onFocusCapture: event => { if (event.target.closest('.lf-unified-page')) focus.current.set(section, event.target); } },
      h('link', { key: 'chat-styles', rel: 'stylesheet', href: new URL('./chat-markdown.css', import.meta.url).href }),
      h('section', { className: 'lf-unified-page lf-runtime-page', hidden: !isReception, 'aria-label': '消息与回复', key: 'chat' }, runtimePage),
      [...pages.current].map(([name, content]) => h('section', { className: 'lf-unified-page ' + (name === 'plan' ? 'lf-model-page' : ''), hidden: activePage !== name, 'aria-label': labels[activePage === name ? section : name] || name, key: name },
        React.isValidElement(content) ? React.cloneElement(content, { isActive: name === activePage,
          ...(name === 'assistantChat' ? { catalogOnly: section === 'productCatalog', rail: layout.rail, setRail: layout.setRail } : {}) }) : content)));
  }
  function ModelSettingsPanel() {
    const [url, setURL] = React.useState(''), [error, setError] = React.useState(''), [loaded, setLoaded] = React.useState(false), [ready, setReady] = React.useState(false), [attempt, setAttempt] = React.useState(0);
    const frameRef = React.useRef(null);
    React.useEffect(() => {
      let active = true;
      setURL(''); setLoaded(false); setReady(false); setError('');
      api.localModelPage().then(unwrap).then(data => {
        if (!data?.url) throw new Error('模型与 API 页面地址为空，请重试。');
        if (active) setURL(data.url);
      }).catch(failure => { if (active) setError(failure.message || '模型与 API 页面暂时无法打开，请重试。'); });
      return () => { active = false; };
    }, [attempt]);
    React.useEffect(() => {
      if (!url) return undefined;
      let expectedOrigin = '';
      try { expectedOrigin = new URL(url, window.location.href).origin; } catch { setError('模型与 API 页面地址无效，请重试。'); return undefined; }
      const receiveReady = event => {
        if (event.source !== frameRef.current?.contentWindow || event.origin !== expectedOrigin || event.data?.type !== 'lf:model-settings-ready') return;
        setReady(true); setLoaded(true); setError('');
        try { frameRef.current.contentWindow.postMessage({ type: 'lf:motion', reduced: reducedMotion() }, expectedOrigin); } catch {}
      };
      window.addEventListener('message', receiveReady);
      return () => window.removeEventListener('message', receiveReady);
    }, [url]);
    React.useEffect(() => {
      if (!url || ready || error) return undefined;
      const timer = setTimeout(() => setError('模型与 API 页面加载超时，请点击“重试”。'), 8000);
      return () => clearTimeout(timer);
    }, [url, ready, error]);
    const retry = () => setAttempt(value => value + 1);
    const targetOrigin = (() => { try { return new URL(url, window.location.href).origin; } catch { return ''; } })();
    return h('div', { className: 'lf-inline-model-settings' }, error ? h('p', { className: 'lf-error', role: 'alert' }, error) : null,
      error ? h(Button, { className: 'lf-model-retry', onClick: retry }, '重试') : null,
      !ready && !error ? h('div', { className: 'lf-inline-loading', role: 'status' }, loaded ? '正在确认模型与 API 设置…' : '正在读取模型与 API 设置…') : null,
      url ? h('iframe', { key: attempt, ref: frameRef, src: url, title: '模型与 API 设置', className: 'lf-model-iframe', onLoad: event => {
        setLoaded(true);
        if (targetOrigin) { try { event.currentTarget.contentWindow.postMessage({ type: 'lf:model-settings-ping' }, targetOrigin); } catch {} }
      }, onError: () => setError('模型与 API 页面加载失败，请点击“重试”。'), referrerPolicy: 'no-referrer' }) : null);
  }
  function ChatWelcome({ state }) {
    return h('div', { className: 'lf-chat-welcome' },
      h('div', { className: 'lf-chat-welcome-main' }, h('img', { src: new URL('../lumaflow-logo.svg', import.meta.url).href, alt: '', 'aria-hidden': true }),
        h('h2', null, state.isRunning ? '正在等待新的会话消息' : '把对话与工作，放在一起'),
        h('p', null, state.isRunning ? '识别到需要处理的新消息后，来信和回复草稿会显示在这里。' : '先确认平台和接待范围，再启动消息处理。来信、草稿与发送状态会在这里统一呈现。')),
      h('div', { className: 'lf-chat-quick-actions' },
        h('button', { type: 'button', onClick: () => api.openSettings(state.platform) }, h(Icon, { name: 'steps', size: 20 }), h('strong', null, '设置回复范围'), h('span', null, '选择接待对象与群聊规则')),
        h('button', { type: 'button', onClick: () => api.openSettings('agents') }, h(Icon, { name: 'video', size: 20 }), h('strong', null, '准备 Agent'), h('span', null, '配置身份、表达与操作示教')),
        h('button', { type: 'button', onClick: () => api.openKnowledgeManager() }, h(Icon, { name: 'book', size: 20 }), h('strong', null, '管理知识资料'), h('span', null, '查看产品与原始文件'))),
      h('p', { className: 'lf-chat-mode-note' }, state.operationMode === 'assisted' ? '当前为人工辅助：收到消息后先生成草稿，确认后再发送。' : '当前为 Agent 模式：启动后按已保存的平台规则处理消息。'));
  }
  function SettingsPanel({ profile, updateState, onUpdate }) {
    const [checking, setChecking] = React.useState(false), [notice, setNotice] = React.useState(''), [error, setError] = React.useState('');
    async function check() {
      setChecking(true); setError(''); setNotice('');
      try { await onUpdate(); setNotice('当前安装版本为 ' + release.label + '。私有仓库的最新版本请在 GitHub 发布页核对。'); }
      catch (failure) { setError(failure.message || '读取版本信息失败，请稍后重试。'); }
      finally { setChecking(false); }
    }
    async function openReleases() {
      setError('');
      try { unwrap(await api.localOpenReleasePage()); }
      catch (failure) { setError(failure.message || '无法打开发布页'); }
    }
    return h('section', { className: 'desktop-panel lf-settings-page' },
      h('div', { className: 'settings-title desktop-settings-title' }, h('h2', null, '设置'), h('span', { className: 'lf-settings-version' }, release.label)),
      h('article', { className: 'desktop-card lf-settings-card' }, h('div', { className: 'lf-settings-card-heading' }, h('h3', null, '账户信息'), h('span', null, '保存在此电脑')),
        h('div', { className: 'lf-settings-identity' }, h('span', { className: 'lf-settings-avatar', 'aria-hidden': true }, (profile?.display_name || '本').slice(0, 1)),
          h('div', null, h('strong', null, profile?.display_name || '本地用户'), h('p', null, '本机账户 · Agent、知识资料和会话记录保存在本机'))),
        h('dl', { className: 'lf-settings-facts' }, h('div', null, h('dt', null, '账户名称'), h('dd', null, profile?.username || 'local-user')), h('div', null, h('dt', null, '模型连接'), h('dd', null, h(Button, { onClick: () => api.openLocalModelSettings() }, '管理模型与 API'))))),
      h('article', { className: 'desktop-card lf-settings-card' }, h('div', { className: 'lf-settings-card-heading' }, h('h3', null, '版本更新'), h('span', null, 'GitHub Releases')),
        h('div', { className: 'lf-settings-update' }, h('div', null, h('strong', null, '当前版本 ' + release.label), h('p', null, '版本号 ' + release.version + ' · Windows 桌面版'), h('p', { className: 'lf-settings-note' }, '从私有仓库发布页查看并下载更新，当前版本不会自动下载安装。')),
          h('div', { className: 'lf-settings-actions' }, h(Button, { disabled: checking || updateState?.phase === 'checking', onClick: check }, checking ? '检查中…' : '检查更新'), h(Button, { primary: true, onClick: openReleases }, '查看发布版本')))),
      h(AppearanceSettings),
      h(BackgroundSettings),
      notice ? h('p', { role: 'status', className: 'lf-notice' }, notice) : null,
      error ? h('p', { role: 'alert', className: 'lf-error' }, error) : null);
  }
  return { useWorkspaceLayout, SidebarBrand, WorkspaceHeader, PersistentPages, ModelSettingsPanel, ChatWelcome, SettingsPanel };
}
