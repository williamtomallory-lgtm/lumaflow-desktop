export function createArchiveWorkspace(ui, MessageWorkspace) {
  const { React, h } = ui;
  return function ArchiveWorkspace({ children, isActive = true }) {
    const [tab, setTab] = React.useState('hosting');
    const tabs = [['hosting','接待记录'],['imports','导入整理']];
    return h('section', { className: 'lf-archive-workspace' },
      h('div', { className: 'lf-archive-workspace-heading' }, h('div', null, h('h2', null, '聊天整理'), h('p', null, '接待记录按客户与群聊归类，导入资料保留独立来源。')),
        h('div', { className: 'lf-archive-source-tabs', role: 'tablist', 'aria-label': '聊天记录来源' }, tabs.map(([id, name]) => h('button', { type: 'button', key: id, id: 'lf-archive-tab-' + id, role: 'tab', 'aria-controls': 'lf-archive-panel-' + id, 'aria-selected': tab === id, tabIndex: tab === id ? 0 : -1, onClick: () => setTab(id), onKeyDown: event => { if (['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) { event.preventDefault(); const index=tabs.findIndex(([key])=>key===tab); const next = event.key === 'Home' ? tabs[0][0] : event.key === 'End' ? tabs.at(-1)[0] : tabs[(index+(event.key==='ArrowRight'?1:tabs.length-1))%tabs.length][0]; setTab(next); document.getElementById('lf-archive-tab-' + next)?.focus(); } } }, name)))),
      h('div', { id: 'lf-archive-panel-hosting', className: 'lf-archive-hosting', hidden: tab !== 'hosting', role: 'tabpanel', 'aria-labelledby': 'lf-archive-tab-hosting' }, h(MessageWorkspace, { archive: true, isActive: isActive && tab === 'hosting' })),
      h('div', { id: 'lf-archive-panel-imports', className: 'lf-archive-imports', hidden: tab !== 'imports', role: 'tabpanel', 'aria-labelledby': 'lf-archive-tab-imports' }, children));
  };
}
