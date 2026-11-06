export function createReplyPolicyPanel(ui) {
  const { React, h, request, upload, Button } = ui;
  return function ReplyPolicyPanel({ agent }) {
    const [draft, setDraft] = React.useState(null), [images, setImages] = React.useState([]), [error, setError] = React.useState(''), [notice, setNotice] = React.useState(''), [busy, setBusy] = React.useState(false), [dirty, setDirty] = React.useState(false);
    const generation = React.useRef(0), file = React.useRef(null);
    const route = '/local/reply-policy?agent_id=' + agent.id;
    React.useEffect(() => {
      let active = true; generation.current++; setDraft(null); setError(''); setNotice(''); setDirty(false);
      request(route).then(data => { if (active) { setDraft(data.policy); setImages(data.images); } }).catch(e => { if (active) setError(e.message); });
      return () => { active = false; generation.current++; };
    }, [agent.id]);
    const change = (key, value) => { setDraft(current => ({ ...current, [key]: value })); setDirty(true); setNotice(''); };
    const payment = (key, value) => { setDraft(current => ({ ...current, payment: { ...current.payment, [key]: value } })); setDirty(true); setNotice(''); };
    async function save() {
      const run = generation.current; setBusy(true); setError('');
      try { const data = await request(route, 'PUT', draft); if (run === generation.current) { setDraft(data.policy); setImages(data.images); setDirty(false); setNotice('接待身份、回复要求和收款截图设置已保存。'); } }
      catch (e) { if (run === generation.current) setError(e.message); }
      finally { if (run === generation.current) setBusy(false); }
    }
    async function addImage(event) {
      const image = event.target.files?.[0]; event.target.value = ''; if (!image) return;
      if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp'].includes(image.type) || image.size > 15 * 1024 * 1024) { setError('请选择15MB以内的收款截图。'); return; }
      const run = generation.current; setBusy(true); setError('');
      try {
        const data = await upload({ kind: 'resource', agentId: agent.id, name: image.name, type: image.type, bytes: await image.arrayBuffer() });
        if (run === generation.current) { setImages(current => [...current, { id: data.resource.id, name: data.resource.name }]); payment('resource_id', String(data.resource.id)); setNotice('截图已上传，保存设置后使用。'); }
      } catch (e) { if (run === generation.current) setError(e.message); }
      finally { if (run === generation.current) setBusy(false); }
    }
    const field = (label, key, max, multiline = false) => h('label', { className: 'lf-field' }, h('span', null, label), h(multiline ? 'textarea' : 'input', { value: draft[key], maxLength: max, rows: multiline ? 3 : undefined, onChange: event => change(key, event.target.value) }));
    return h('section', { className: 'lf-card lf-reply-policy', 'aria-label': '接待身份与收款设置' },
      h('div', { className: 'lf-section-heading' }, h('h3', null, '接待身份与收款设置')),
      h('p', { className: 'lf-footnote' }, '让回复代表你的商家。回答业务问题前先查对应资料；找不到依据时先确认。'),
      error ? h('div', { className: 'lf-error', role: 'alert' }, error) : null,
      !draft ? h('p', { role: 'status' }, error ? '设置暂未读取成功。重新打开此 Agent 可重试。' : '正在读取接待设置…') : h('fieldset', { disabled: busy, style: { border: 0, padding: 0, margin: 0 } },
        h('div', { className: 'lf-form-two' }, field('服务平台', 'platform_name', 80), field('代表哪家商家工作', 'company_name', 120)),
        field('对外接待身份', 'staff_name', 80), field('说话口吻', 'tone', 500), field('补充接待要求', 'extra_prompt', 4000, true),
        h('label', { className: 'lf-review-check' }, h('input', { type: 'checkbox', checked: draft.payment.enabled, onChange: event => payment('enabled', event.target.checked) }), '客户明确准备付款时，发送以下收款截图'),
        h('label', { className: 'lf-field' }, h('span', null, '收款截图'), h('select', { value: draft.payment.resource_id, onChange: event => payment('resource_id', event.target.value) }, h('option', { value: '' }, '选择本 Agent 的已上传图片'), images.map(image => h('option', { key: image.id, value: image.id }, image.name)))),
        h('input', { ref: file, type: 'file', accept: '.png,.jpg,.jpeg,.webp,.gif,.bmp', hidden: true, onChange: addImage }),
        h(Button, { onClick: () => file.current.click() }, '上传收款截图'),
        h('label', { className: 'lf-field', style: { marginTop: 15 } }, h('span', null, '发图时的配文'), h('textarea', { value: draft.payment.prompt, maxLength: 1500, rows: 3, onChange: event => payment('prompt', event.target.value) })),
        h('p', { className: 'lf-footnote' }, '已付款、退款或暂不付款时不发图。发图遵循平台当前回复模式；到账由同事核实。'),
        notice ? h('p', { className: 'lf-notice', role: 'status' }, notice) : null,
        h('div', { className: 'lf-actions' }, h(Button, { primary: true, disabled: busy || !dirty, onClick: save }, '保存接待设置'), h('span', { className: 'lf-footnote' }, busy ? '正在保存…' : dirty ? '有未保存的修改' : '已保存'))));
  };
}
