/* Interaction-only prototype. All records below are synthetic; no APIs are called. */
(() => {
  const variant = document.body.dataset.previewVariant;
  const P = { platformTab: 'sync', archiveTab: 'history', detected: false, account: 'demo-a', status: 'idle', synced: false, progress: 0, query: '', selected: 'demo-01', historyView: 'contacts', fail: '', taskTargets: [], tasks: [], note: '', focus: null, allowed: '示例客户林女士\n示例安装沟通群', memory: '待人工确认' };
  const names = ['示例客户林女士', '示例客户周先生', '同名客户', '同名客户', '示例安装沟通群', '示例项目群', '示例客户陈先生', '示例客户李女士', '示例供应商', '示例公众号', '示例客户王先生', '示例客户张女士'];
  const people = names.map((name, i) => ({ id: 'demo-' + String(i + 1).padStart(2, '0'), name, kind: i === 4 || i === 5 ? '群聊' : i === 9 ? '公众号' : '联系人', count: [8, 7, 5, 8][i] || 0 }));
  const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const btn = (label, action, primary = false, extra = '') => `<button type="button" class="np-button${primary ? ' primary' : ''}" data-next-action="${action}" ${extra}>${label}</button>`;
  const tag = text => `<span class="np-tag">${text}</span>`;
  const tabs = (current, items, type) => `<div class="np-tabs" role="tablist">${items.map(([id, label]) => `<button type="button" role="tab" aria-selected="${current === id}" data-next-action="${type}" data-value="${id}">${label}</button>`).join('')}</div>`;
  const currentPage = () => state.page;
  const redraw = () => variant === 'a' ? go(currentPage()) : variant === 'b' ? render() : renderPage();
  const navigate = page => {
    const target = page === 'platform' && variant !== 'a' ? 'platforms' : page === 'analytics' && variant === 'c' ? 'data' : page;
    if (variant === 'a') go(target);
    else if (variant === 'b') showPage(target);
    else { state.page = target; renderPage(); }
  };
  const notice = () => P.note ? `<div class="np-notice" role="status">${escape(P.note)}</div>` : '';
  const heading = (title, subtitle) => `<div class="np-heading"><div><h2>${title}</h2><p>${subtitle}</p></div>${tag('交互演示')}</div>`;

  function platformNext() {
    const top = heading('平台设置', '沿用现有接待设置，新增本机联系人与全部历史的同步入口。');
    const nav = tabs(P.platformTab, [['scope', '接待名单'], ['persona', '人设与指令'], ['sync', '数据同步'], ['test', '回复测试'], ['logs', '运行日志'], ['advanced', '高级设置']], 'platform-tab');
    let body = '';
    if (P.platformTab === 'sync') body = syncPage();
    if (P.platformTab === 'scope') body = `<section class="np-section"><h3>接待范围</h3><label class="np-check"><input type="checkbox" checked>仅接待允许名单</label><label>允许接待对象<textarea id="np-allow">${escape(P.allowed)}</textarea></label><div class="np-actions">${btn('从已同步通讯录选择', 'pick-allow')}${btn('保存接待名单', 'save-scope', true)}</div><label class="np-check"><input type="checkbox" checked>群聊只处理明确 @ 本账号的来信</label><p class="np-muted">同步联系人不会自动加入接待名单，也不会赋予发送权限。</p></section>`;
    if (P.platformTab === 'persona') body = `<section class="np-section"><h3>当前 Agent：接待助手（演示）</h3><p>这里引用当前 Agent 的身份与接待要求；完整修改统一在 Agent 页面完成。</p><dl><dt>服务范围</dt><dd>灯具咨询、资料查询与待核实事项交接</dd><dt>业务边界</dt><dd>价格、库存与交期没有资料时交人工核对</dd></dl>${btn('打开 Agent 设置', 'go-agents', true)}</section>`;
    if (P.platformTab === 'test') body = `<section class="np-section"><h3>模拟一条客户来信</h3><label>客户来信<textarea id="np-test-text">我想找餐厅使用的灯具，可以帮我看看吗？</textarea></label>${btn('生成测试回复', 'test-reply', true)}<div id="np-test-result" class="np-result" aria-live="polite"></div><p class="np-muted">仅显示演示回复，不连接模型，不发送微信。</p></section>`;
    if (P.platformTab === 'logs') body = `<section class="np-section"><h3>最近处理记录（演示）</h3><table class="np-table"><thead><tr><th>事项</th><th>结果</th></tr></thead><tbody><tr><td>示例来信</td><td>草稿待人工确认</td></tr><tr><td>历史同步</td><td>${P.synced ? '12 条联系人记录、28 条示例消息已归档' : '尚未开始'}</td></tr><tr><td>历史消息触发回复</td><td>0 次</td></tr></tbody></table></section>`;
    if (P.platformTab === 'advanced') body = `<section class="np-section"><h3>高级设置</h3><label>接待时区<select><option>America/Toronto</option><option>Asia/Shanghai</option></select></label><label>允许接待时间<input value="09:00 — 18:00"></label>${btn('保存设置', 'save-generic', true)}<p class="np-muted">平台列出一个入口，不代表该平台全部功能已经验证。</p></section>`;
    return `<div class="np-screen">${top}${nav}${notice()}${body}</div>`;
  }

  function syncPage() {
    const running = P.status === 'running';
    const label = ['检测读取条件', '校验本机只读副本', '导入联系人与会话', '合并历史消息', '核对来源与消息数量'][Math.min(P.progress, 4)];
    return `<div class="np-grid"><section class="np-section"><h3>联系人与本机全部历史</h3><p>一次读取本机已保存的联系人和历史；后续重新同步按来源身份与消息编号合并。</p><label>读取来源<select id="np-source"><option>本机微信数据库 · 只读副本</option><option>本地导出文件 · 备用导入演示</option></select></label><div class="np-actions">${btn('检测本机账号', 'detect', false, running ? 'disabled' : '')}${P.detected ? tag('发现 2 个演示账号') : ''}</div>${P.detected ? `<label>选择来源账号<select id="np-account" ${running ? 'disabled' : ''}><option value="demo-a" ${P.account === 'demo-a' ? 'selected' : ''}>演示账号 A · 当前可读取</option><option value="demo-b" ${P.account === 'demo-b' ? 'selected' : ''}>演示账号 B · 尚未登录</option></select></label>` : '<p class="np-muted">先检测，再选择需要同步的来源账号。</p>'}<div class="np-actions">${btn(P.synced ? '重新同步并合并' : '同步联系人与全部本机历史', 'sync-start', true, running ? 'disabled' : '')}${running ? btn('取消本次同步', 'sync-cancel') : ''}</div>${running ? `<div class="np-progress" role="status" aria-live="polite"><strong>${label}（模拟）</strong><p>步骤 ${P.progress + 1} / 5 · ${P.progress > 2 ? '已整理 12 条联系人记录，正在处理示例消息。' : '未写入新的历史记录。'}</p></div>` : ''}${P.status === 'cancelled' ? '<p class="np-warning">本次同步已取消。之前成功归档的数据保留。</p>' : ''}${P.status === 'failed' ? `<p class="np-warning" role="alert">${escape(P.fail)}</p>` : ''}${P.synced ? `<div class="np-result"><h3>本机快照已归档（示例）</h3><dl><dt>联系人记录</dt><dd>12 条，含群聊与公众号</dd><dt>有消息的会话</dt><dd>4 个</dd><dt>历史消息</dt><dd>28 条</dd><dt>演示覆盖日期</dt><dd>2026-04-25 至 2026-11-11</dd><dt>本次新接待／发送</dt><dd>0 次</dd></dl><div class="np-actions">${btn('查看已同步联系人', 'view-contacts', true)}${btn('查看历史消息', 'view-history')}</div></div>` : ''}</section><aside class="np-side"><h3>这次会同步什么</h3><ul><li>本机联系人身份、昵称与备注</li><li>已落盘的私聊和群聊消息</li><li>消息原文、方向和原始时间</li><li>媒体类型与原件可用状态</li></ul><h3>覆盖范围</h3><p>手机上还没迁移到电脑的早期记录，需要先通过微信迁移，再重新同步。</p><p>没有原件的图片、语音、视频和文件明确标为未获取。</p><h3>验证异常分支</h3><div class="np-actions">${btn('模拟读取失败', 'simulate-failure')}${btn('模拟空间不足', 'simulate-space')}</div><p class="np-muted">这里所有账号、数量和进度均为演示，不读取真实数据库。</p></aside></div>`;
  }

  const historyMessages = person => Array.from({ length: person.count }, (_, i) => ({ outgoing: i % 3 === 1, time: `2026-11-11 10:${String(10 + i).padStart(2, '0')}`, text: i === 3 ? '[图片：原件尚未核验]' : i % 3 === 1 ? '我先核对资料，再和您确认具体规格。' : ['想了解餐厅灯具怎么选。', '餐桌大概有六人位。', '需要再确认一下安装条件。'][i % 3] }));
  function archiveNext() {
    let body;
    if (P.archiveTab === 'history') body = historyPage();
    else if (P.archiveTab === 'reception') body = `<section class="np-section"><h3>接待记录（演示）</h3><table class="np-table"><tr><th>客户</th><th>来信</th><th>结果</th><th>操作</th></tr><tr><td>示例客户林女士</td><td>咨询餐厅灯具</td><td>草稿待确认</td><td>${btn('查看对应对话', 'go-messages')}</td></tr></table><p class="np-muted">历史库导入的 28 条示例消息不会混入实时接待次数。</p></section>`;
    else if (P.archiveTab === 'imports') body = `<section class="np-section"><h3>导入整理</h3><label>演示原文<textarea id="np-import-text">客户希望了解餐厅灯具；安装尺寸和预算尚未提供。</textarea></label><div class="np-actions">${btn('生成整理预览', 'summarize', true)}${btn('查看文件导入分支', 'import-branch')}</div><div id="np-summary" class="np-result" aria-live="polite"></div></section>`;
    else body = `<section class="np-section"><h3>客户记忆管理 ${tag('下一阶段规划')}</h3><p>与产品知识分开保存；这里只使用示例记录。</p><table class="np-table"><tr><th>内容</th><th>来源</th><th>状态</th><th>操作</th></tr><tr><td>示例客户偏好简洁风格</td><td>演示对话片段 01</td><td id="np-memory-state">${escape(P.memory)}</td><td>${btn('查看来源', 'memory-source')}${btn('确认', 'memory-confirm')}${btn('标记失效', 'memory-invalidate')}</td></tr></table></section>`;
    return `<div class="np-screen">${heading('聊天整理', '接待决策、微信历史、导入资料与客户记忆分别查看。')}${tabs(P.archiveTab, [['reception', '接待记录'], ['history', '微信联系人与历史'], ['imports', '导入整理'], ['memory', '客户记忆 · 规划']], 'archive-tab')}${notice()}${body}</div>`;
  }

  function historyPage() {
    if (!P.synced) return `<section class="np-section np-empty"><h3>尚未同步本机历史</h3><p>在平台设置中检测账号并完成一次全量同步。</p>${btn('前往数据同步', 'go-sync', true)}</section>`;
    const filtered = people.filter(person => (P.historyView !== 'conversations' || person.count) && (!P.query || (person.name + person.id).includes(P.query)));
    const person = people.find(person => person.id === P.selected) || people[0];
    return `<div class="np-history-head"><p>来源：演示账号 A · 12 条联系人记录 · 4 个有消息的会话 · 28 条示例消息</p>${btn('重新同步', 'go-sync')}</div>${tabs(P.historyView, [['contacts', '全部联系人'], ['conversations', '有消息的会话']], 'history-tab')}<div class="np-browser"><aside><label>搜索联系人或来源身份<input id="np-contact-search" type="search" value="${escape(P.query)}" placeholder="昵称、备注、来源标识"></label><div class="np-person-list">${filtered.length ? filtered.map(person => `<button type="button" class="np-person ${P.selected === person.id ? 'selected' : ''}" data-next-action="person" data-value="${person.id}"><strong>${escape(person.name)}</strong><span>${person.kind} · ${person.count} 条示例消息</span><small>来源身份：${person.id}</small></button>`).join('') : '<p>没有匹配记录。</p>'}</div></aside><section class="np-transcript"><div class="np-person-heading"><div><h3>${escape(person.name)}</h3><p>演示来源身份：${person.id}</p></div>${btn('加入待建任务对象', 'select-task-person')}</div><div class="np-message-list">${person.count ? historyMessages(person).map(message => `<article class="np-message ${message.outgoing ? 'outgoing' : ''}"><div><strong>${message.outgoing ? '本账号历史发言' : escape(person.name)}</strong><time>${message.time}</time></div><p>${message.text}</p></article>`).join('') : '<p class="np-empty">该联系人在本机快照中没有历史消息。</p>'}</div><p class="np-muted">同名联系人不自动合并；历史出信不充当新发送回执。</p></section></div>`;
  }

  function dialog(title, body, footer = btn('关闭', 'modal-close')) {
    P.focus = document.activeElement;
    let element = document.getElementById('np-modal');
    if (!element) { element = document.createElement('dialog'); element.id = 'np-modal'; element.className = 'np-modal'; document.body.appendChild(element); }
    element.innerHTML = `<header><h2>${title}</h2>${btn('关闭', 'modal-close')}</header><div class="np-modal-body">${body}</div><footer>${footer}</footer>`;
    element.showModal();
  }
  function closeModal() { document.getElementById('np-modal')?.close(); if (P.focus?.isConnected) P.focus.focus(); }
  function pickPerson(mode) {
    if (!P.synced) { dialog('还没有已同步通讯录', '<p>先在数据同步中完成一次读取，再选择联系人。不会因此自动发送消息。</p>', btn('取消', 'modal-close') + btn('前往同步', 'modal-sync', true)); return; }
    dialog(mode === 'allow' ? '选择要加入接待名单的对象' : '从已同步通讯录选择任务对象', `<p class="np-muted">同名对象按来源身份分列。选择联系人不等于授权自动发送。</p><div class="np-pick-list">${people.filter(person => person.kind !== '公众号').map(person => `<label class="np-check"><input type="checkbox" name="np-picked" value="${person.id}"><span>${person.name}<small> ${person.id} · ${person.kind}</small></span></label>`).join('')}</div>`, btn('取消', 'modal-close') + btn('确认选择', mode === 'allow' ? 'apply-allow' : 'apply-targets', true));
  }
  function taskExtra() {
    return `<section class="np-task-extra"><div class="np-task-extra-head"><div><h3>已同步通讯录与定时任务</h3><p>选择明确对象，再确认账号、内容与计划时间。</p></div><div class="np-actions">${btn('从已同步通讯录选择', 'pick-targets')}${btn('创建演示定时任务', 'create-task', true)}</div></div>${P.taskTargets.length ? `<p>待建任务对象：${P.taskTargets.map(person => escape(person.name) + '（' + person.id + '）').join('、')}</p>` : '<p class="np-muted">尚未选择已同步对象。导入历史不会创建发送任务。</p>'}${P.tasks.map(task => `<div class="np-task-row"><div><strong>${escape(task.title)}</strong><p>${escape(task.target)} · ${escape(task.date)} · ${task.status}</p></div><div class="np-actions">${btn(task.status === '已暂停' ? '恢复计划' : '暂停', 'toggle-task', false, `data-value="${task.id}"`)}${btn('删除', 'delete-task', false, `data-value="${task.id}"`)}</div></div>`).join('')}</section>`;
  }

  if (variant === 'a') { pages.platform = platformNext; pages.organize = archiveNext; const original = pages.tasks; pages.tasks = () => taskExtra() + original(); }
  else if (variant === 'b') { platformsPage = platformNext; organizePage = archiveNext; const original = tasksPage; tasksPage = () => taskExtra() + original(); }
  else { platformPage = platformNext; organizePage = archiveNext; const original = taskPage; taskPage = () => taskExtra() + original(); }

  let timer;
  document.addEventListener('click', event => {
    const memoryEntry = event.target.closest('[data-knowledge="memory"], [data-action="knowledge-tab"][data-tab="memory"]');
    if (!memoryEntry) return;
    event.preventDefault(); event.stopImmediatePropagation(); P.archiveTab = 'memory'; P.note = ''; navigate('organize');
  }, true);
  document.addEventListener('click', event => {
    const control = event.target.closest('[data-next-action]'); if (!control || control.disabled) return;
    const action = control.dataset.nextAction;
    if (action === 'platform-tab') { P.platformTab = control.dataset.value; P.note = ''; redraw(); }
    if (action === 'archive-tab') { P.archiveTab = control.dataset.value; P.note = ''; redraw(); }
    if (action === 'history-tab') { P.historyView = control.dataset.value; redraw(); }
    if (action === 'person') { P.selected = control.dataset.value; redraw(); }
    if (action === 'detect') { P.detected = true; P.note = '账号检测演示完成：A 可读取，B 需要先登录对应微信账号。'; redraw(); }
    if (action === 'sync-start') {
      if (!P.detected) { P.note = '请先点击“检测本机账号”，确认来源后再同步。'; redraw(); return; }
      if (P.account === 'demo-b') { P.status = 'failed'; P.fail = '演示账号 B 尚未登录，本次没有写入历史；之前的归档保留。'; redraw(); return; }
      const existed = P.synced; P.status = 'running'; P.progress = 0; P.note = ''; redraw();
      clearInterval(timer); timer = setInterval(() => { P.progress++; if (P.progress >= 5) { clearInterval(timer); P.status = 'done'; P.synced = true; P.note = existed ? '重新合并完成（演示）：新增 0 条，复用 28 条，没有重复导入。' : '全量同步演示完成：12 条联系人记录、4 个会话、28 条示例消息。'; } if (['platform', 'platforms'].includes(currentPage())) redraw(); }, 450);
    }
    if (action === 'sync-cancel') { clearInterval(timer); P.status = 'cancelled'; P.note = '取消后不提交本次未完成的历史。'; redraw(); }
    if (action === 'simulate-failure' || action === 'simulate-space') { clearInterval(timer); P.status = 'failed'; P.fail = action === 'simulate-space' ? '临时副本所在盘空间不足。请更换有空间的位置后重试；未标记同步完成。' : '读取条件未通过。请确认所选账号已登录，或使用可信的本地导出文件；未标记同步完成。'; P.note = ''; redraw(); }
    if (action === 'view-contacts' || action === 'view-history') { P.archiveTab = 'history'; P.historyView = action === 'view-history' ? 'conversations' : 'contacts'; P.note = ''; navigate('organize'); }
    if (action === 'go-sync' || action === 'modal-sync') { closeModal(); P.platformTab = 'sync'; P.note = ''; navigate('platform'); }
    if (action === 'go-agents') navigate('agents');
    if (action === 'go-messages') navigate('messages');
    if (action === 'modal-close') closeModal();
    if (action === 'save-scope' || action === 'save-generic') { if (action === 'save-scope') P.allowed = document.getElementById('np-allow').value; P.note = '演示设置已保存，不改变本地软件或真实微信。'; redraw(); }
    if (action === 'test-reply') { const text = document.getElementById('np-test-text').value.trim(); document.getElementById('np-test-result').innerHTML = text ? '<strong>测试回复（演示）</strong><p>可以先了解安装场景与尺寸。具体型号、价格和交期需要核对资料后确认。</p><p class="np-muted">没有向微信发送。</p>' : '<p role="alert">请先输入一条测试来信。</p>'; }
    if (action === 'pick-allow') pickPerson('allow');
    if (action === 'pick-targets') pickPerson('targets');
    if (action === 'apply-allow' || action === 'apply-targets') {
      const ids = [...document.querySelectorAll('input[name="np-picked"]:checked')].map(input => input.value);
      if (!ids.length) { document.querySelector('.np-modal-body').insertAdjacentHTML('afterbegin', '<p class="np-warning" role="alert">请至少选择一个对象。</p>'); return; }
      const selected = people.filter(person => ids.includes(person.id)); closeModal();
      if (action === 'apply-allow') { document.getElementById('np-allow').value = selected.map(person => person.name + ' [' + person.id + ']').join('\n'); }
      else { P.taskTargets = selected; redraw(); }
    }
    if (action === 'select-task-person') { P.taskTargets = [people.find(person => person.id === P.selected)]; P.note = '对象已带入任务页，尚未创建或执行发送。'; navigate('tasks'); }
    if (action === 'create-task') {
      if (!P.taskTargets.length) { pickPerson('targets'); return; }
      dialog('创建演示定时任务', `<p>对象：${P.taskTargets.map(person => escape(person.name) + '（' + person.id + '）').join('、')}</p><label>任务名称<input id="np-task-title" value="示例资料确认提醒"></label><label>发送内容<textarea id="np-task-content">您好，资料需要进一步核对，我们确认后再联系您。</textarea></label><label>计划时间<input id="np-task-date" type="datetime-local" value="2026-11-12T10:00"></label><label class="np-check"><input id="np-task-reviewed" type="checkbox">已核对演示账号、对象和内容</label><p class="np-muted">这里不会启动真实调度器。</p>`, btn('取消', 'modal-close') + btn('创建演示计划', 'save-task', true));
    }
    if (action === 'save-task') {
      if (!document.getElementById('np-task-reviewed').checked || !document.getElementById('np-task-content').value.trim() || !document.getElementById('np-task-title').value.trim() || !document.getElementById('np-task-date').value) { document.querySelector('.np-modal-body').insertAdjacentHTML('afterbegin', '<p class="np-warning" role="alert">请填写名称、内容、时间，并核对对象。</p>'); return; }
      P.tasks.push({ id: String(Date.now()), title: document.getElementById('np-task-title').value, date: document.getElementById('np-task-date').value.replace('T', ' '), target: P.taskTargets.map(person => person.name).join('、'), status: '待执行（演示）' }); closeModal(); redraw();
    }
    if (action === 'toggle-task') { const task = P.tasks.find(task => task.id === control.dataset.value); task.status = task.status === '已暂停' ? '待执行（演示）' : '已暂停'; redraw(); }
    if (action === 'delete-task') { P.tasks = P.tasks.filter(task => task.id !== control.dataset.value); redraw(); }
    if (action === 'summarize') { document.getElementById('np-summary').innerHTML = document.getElementById('np-import-text').value.trim() ? '<strong>整理预览（演示）</strong><p>咨询目的：灯具选型。待补充：安装场景、尺寸、预算。来源：当前输入。</p>' : '<p role="alert">请先输入待整理内容。</p>'; }
    if (action === 'import-branch') dialog('本地文件导入分支', '<ol><li>选择本地文字导出或已解密数据副本</li><li>检测账号身份、格式、时间范围与重复数据</li><li>预览统计，确认后导入独立历史库</li><li>失败时保留已成功归档内容，显示待处理原因</li></ol><p class="np-muted">当前只展示交互步骤，不读取文件。</p>');
    if (action === 'memory-source') dialog('客户记忆来源', '<p>演示对话片段 01：客户希望灯具外观简洁。这里只记录有来源的偏好，不补写价格或订单事实。</p>');
    if (action === 'memory-confirm' || action === 'memory-invalidate') { P.memory = action === 'memory-confirm' ? '已人工确认（演示）' : '已标记失效（演示）'; document.getElementById('np-memory-state').textContent = P.memory; }
  });
  document.addEventListener('change', event => { if (event.target.id === 'np-account') P.account = event.target.value; if (event.target.id === 'np-source' && event.target.selectedIndex === 1) { event.target.selectedIndex = 0; dialog('备用导入流程（规划）', '<p>选择本机导出文件后，先检查账号身份、格式和覆盖时间，再预览数量并合并。</p><p>当前原型仅展示这条备用路径，不读取你的文件；请继续使用内置示例账号体验同步。</p>'); } });
  document.addEventListener('input', event => {
    if (event.target.id !== 'np-contact-search') return;
    const cursor = event.target.selectionStart; P.query = event.target.value; redraw(); const input = document.getElementById('np-contact-search'); input?.focus(); input?.setSelectionRange(cursor, cursor);
  });
  const initial = new URLSearchParams(location.search).get('page');
  if (['messages', 'platform', 'agents', 'knowledge', 'tasks', 'organize', 'analytics', 'models', 'settings', 'flow'].includes(initial)) navigate(initial);
  else redraw();
})();
