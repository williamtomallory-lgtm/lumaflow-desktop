export function createReportsPanel(ui) {
  const { React, h, api, Button, Icon } = ui;
  const labels = { wechat: '微信', wecom: '企业微信', qq: 'QQ', whatsapp: 'WhatsApp' };
  const logos = { wechat: 'wechat-CGaQDEy1.png', wecom: 'wecom-Bopd_nrR.png', qq: 'qq-DI9M1ih7.png', whatsapp: 'whatsapp-BPcdYGc8.png' };
  const number = value => Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0;
  return function ReportsPanel({ onMessage = () => {}, isActive = true }) {
    const [report, setReport] = React.useState(null), [busy, setBusy] = React.useState(false), [error, setError] = React.useState(''), [notice, setNotice] = React.useState('');
    const mounted = React.useRef(true), loading = React.useRef(false);
    React.useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
    async function load() {
      if (loading.current) return; loading.current = true; setBusy(true); setError('');
      try { const result = await api.getReport(); if (!result.ok || !result.report) throw new Error(result.message || '暂时无法读取运行数据'); if (mounted.current) setReport(result.report); }
      catch (failure) { if (mounted.current) setError(failure.message); }
      finally { loading.current = false; if (mounted.current) setBusy(false); }
    }
    React.useEffect(() => { if (isActive) void load(); }, [isActive]);
    async function exportCSV() {
      setError(''); setNotice('');
      try { const result = await api.exportReport(report); if (result.message === '已取消导出') return; if (!result.ok) throw new Error(result.message || '导出未完成'); setNotice(result.message); onMessage(result.message); }
      catch (failure) { setError(failure.message); }
    }
    const metric = (label, value, note, icon) => h('article', { className: 'lf-report-metric', key: label }, h('div', { className: 'lf-report-metric-top' }, h('span', null, label), h(Icon, { name: icon, size: 20 })), h('strong', null, number(value).toLocaleString('zh-CN')), h('small', null, note));
    const fact = (label, value) => h('div', { key: label }, h('dt', null, label), h('dd', null, value));
    return h('section', { className: 'desktop-panel lf-reports-page' },
      h('div', { className: 'lf-page-heading' }, h('div', null, h('h2', null, '运行数据'), h('p', null, '查看模型请求、回复生成与实际发送记录。')),
        h('div', { className: 'lf-actions' }, h(Button, { onClick: load, disabled: busy }, h(Icon, { name: 'refresh', size: 16 }), busy ? '正在刷新…' : '刷新'), h(Button, { primary: true, onClick: exportCSV, disabled: !report }, h(Icon, { name: 'download', size: 16 }), '导出运行数据'))),
      error ? h('p', { className: 'lf-error', role: 'alert' }, error, h(Button, { onClick: load }, '重试')) : null,
      !report && busy ? h('div', { className: 'lf-empty', role: 'status' }, '正在读取运行数据…') : null,
      report ? h(React.Fragment, null,
        h('div', { className: 'lf-report-grid' }, metric('模型请求', report.request_count, '本机累计请求次数', 'api'), metric('生成回复', report.reply_count, '模型决定生成回复的次数', 'chat'), metric('已发送', report.sent_count, '记录为发送成功的次数', 'send'), metric('异常记录', report.failed_count, '模型请求或发送异常', 'alert')),
        h('div', { className: 'lf-report-columns' },
          h('article', { className: 'lf-card' }, h('div', { className: 'lf-section-heading' }, h('h3', null, '平台请求分布'), h('span', { className: 'lf-pill muted' }, '按累计次数')),
            Object.entries(labels).map(([platform, label]) => h('div', { className: 'lf-report-platform-row', key: platform }, h('img', { src: new URL('../' + logos[platform], import.meta.url).href, alt: '', 'aria-hidden': true }), h('span', null, label), h('progress', { value: number(report.platform_requests?.[platform]), max: Math.max(number(report.request_count), 1), 'aria-label': label + '模型请求占比' }), h('strong', null, number(report.platform_requests?.[platform]) + ' 次'))),
            h('p', { className: 'lf-report-caption' }, '模型请求不等于成功回复；实际发送以发送记录为准。')),
          h('article', { className: 'lf-card' }, h('div', { className: 'lf-section-heading' }, h('h3', null, '处理与响应')),
            h('dl', { className: 'lf-report-facts' }, fact('无需回复', number(report.no_reply_count) + ' 次'), fact('人工确认', number(report.assisted_count) + ' 次'), fact('人工修改', number(report.edited_count) + ' 次'), fact('发送附件', number(report.attachment_count) + ' 个'), fact('平均模型耗时', report.average_latency_milliseconds ? (number(report.average_latency_milliseconds) / 1000).toFixed(2) + ' 秒' : '暂无记录'), fact('95% 请求耗时不超过', report.p95_latency_milliseconds ? (number(report.p95_latency_milliseconds) / 1000).toFixed(2) + ' 秒' : '暂无记录')),
            h('p', { className: 'lf-report-caption' }, '仅汇总此电脑保存的运行记录。')))) : null,
      notice ? h('p', { role: 'status', className: 'lf-notice' }, notice) : null);
  };
}
