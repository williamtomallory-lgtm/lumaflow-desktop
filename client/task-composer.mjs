const WEEKDAYS = [
  { value: 1, label: '一', full: '周一' },
  { value: 2, label: '二', full: '周二' },
  { value: 3, label: '三', full: '周三' },
  { value: 4, label: '四', full: '周四' },
  { value: 5, label: '五', full: '周五' },
  { value: 6, label: '六', full: '周六' },
  { value: 7, label: '日', full: '周日' }
];

const PLATFORM_LABELS = {
  wechat: '微信',
  wecom: '企业微信',
  qq: 'QQ',
  whatsapp: 'WhatsApp'
};

const COMMON_TIME_ZONES = [
  ['America/Toronto', '多伦多（America/Toronto）'],
  ['America/Vancouver', '温哥华（America/Vancouver）'],
  ['America/New_York', '纽约（America/New_York）'],
  ['America/Los_Angeles', '洛杉矶（America/Los_Angeles）'],
  ['Asia/Shanghai', '中国大陆（Asia/Shanghai）'],
  ['Asia/Tokyo', '东京（Asia/Tokyo）'],
  ['Europe/London', '伦敦（Europe/London）'],
  ['Australia/Sydney', '悉尼（Australia/Sydney）'],
  ['UTC', 'UTC']
];

const pad2 = value => String(value).padStart(2, '0');

export function localDateValue(date = new Date()) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function localTimeValue(date = new Date()) {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function isoWeekday(date) {
  return ((date.getDay() + 6) % 7) + 1;
}

function partsInTimeZone(date, timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, calendar: 'gregory', numberingSystem: 'latn', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(date).filter(item => item.type !== 'literal').map(item => [item.type, item.value]));
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day), hour: Number(parts.hour), minute: Number(parts.minute), second: Number(parts.second) };
}

export function zonedDateTime(date, time, timeZone) {
  const [hours, minutes] = String(time || '').split(':').map(Number);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date)) || !Number.isInteger(hours) || !Number.isInteger(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  if (!timeZone) return new Date(`${date}T${pad2(hours)}:${pad2(minutes)}:00`);
  try {
    const [year, month, day] = date.split('-').map(Number);
    const target = Date.UTC(year, month - 1, day, hours, minutes, 0);
    let guess = target;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const local = partsInTimeZone(new Date(guess), timeZone);
      guess += target - Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second);
    }
    const result = new Date(guess);
    const check = partsInTimeZone(result, timeZone);
    if (check.year !== year || check.month !== month || check.day !== day || check.hour !== hours || check.minute !== minutes) return null;
    return result;
  } catch {
    return null;
  }
}

export function localDateTime(date, time, timeZone) {
  return zonedDateTime(date, time, timeZone);
}

export function nextWeeklyRun(weekdays, time, now = new Date(), timeZone) {
  const selected = new Set((weekdays || []).map(Number).filter(value => value >= 1 && value <= 7));
  if (!selected.size) return null;
  if (timeZone) {
    let current;
    try { current = partsInTimeZone(now, timeZone); } catch { return null; }
    const base = new Date(Date.UTC(current.year, current.month - 1, current.day));
    for (let offset = 0; offset < 8; offset += 1) {
      const candidateDate = new Date(base);
      candidateDate.setUTCDate(base.getUTCDate() + offset);
      const day = candidateDate.getUTCDay() || 7;
      if (!selected.has(day)) continue;
      const date = `${candidateDate.getUTCFullYear()}-${pad2(candidateDate.getUTCMonth() + 1)}-${pad2(candidateDate.getUTCDate())}`;
      const candidate = zonedDateTime(date, time, timeZone);
      if (candidate && candidate.getTime() > now.getTime()) return candidate;
    }
    return null;
  }
  for (let offset = 0; offset < 8; offset += 1) {
    const candidate = new Date(now);
    candidate.setDate(now.getDate() + offset);
    candidate.setHours(0, 0, 0, 0);
    const day = isoWeekday(candidate);
    if (!selected.has(day)) continue;
    const [hours, minutes] = String(time || '').split(':').map(Number);
    if (!Number.isInteger(hours) || !Number.isInteger(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
    candidate.setHours(hours, minutes, 0, 0);
    if (candidate.getTime() > now.getTime()) return candidate;
  }
  return null;
}

export function nextScheduleRun(schedule, now = new Date()) {
  if (!schedule || schedule.kind === 'once') return localDateTime(schedule?.date, schedule?.time, schedule?.timeZone);
  return nextWeeklyRun(schedule.weekdays, schedule.time, now, schedule.timeZone);
}

function nextHourDate() {
  const result = new Date(Date.now() + 60 * 60 * 1000);
  result.setSeconds(0, 0);
  return result;
}

function formatPlanDate(date, options = {}) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '时间待设置';
  return new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', weekday: 'short', ...options }).format(date);
}

function formatNextRun(date, time, timeZone) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '下次时间待设置';
  return `下次 ${formatPlanDate(date, timeZone ? { timeZone } : {})} ${time}`;
}

function uniqueById(rows) {
  return [...new Map(rows.map(row => [row.id || row.title, row])).values()];
}

function safeText(value, max = 300) {
  return String(value ?? '').replace(/[\u0000\r\n]+/g, ' ').trim().slice(0, max);
}

function resultError(result, fallback = '本机列表读取失败') {
  if (result?.status === false) return new Error(result.msg || fallback);
  return null;
}

function getLocalRequest() {
  return window.yijian?.localWorkspaceRequest;
}

function makeRequest(route, method = 'GET', body) {
  const request = getLocalRequest();
  if (typeof request !== 'function') return Promise.reject(new Error('本机任务服务尚未就绪，请重试。'));
  return request({ route, method, ...(body === undefined ? {} : { body }) }).then(result => {
    const failure = resultError(result);
    if (failure) throw failure;
    return result?.data ?? result;
  });
}

function focusFirstInvalid(root) {
  window.setTimeout(() => root?.querySelector('[aria-invalid="true"]')?.focus(), 0);
}

export function createTaskComposer({ React, h = React?.createElement, confirmAction, useLegacyDialogA11y }) {
  if (!React || typeof h !== 'function') throw new Error('任务编辑器缺少 React 运行时');
  const Fragment = React.Fragment;
  const confirm = confirmAction || (options => Promise.resolve(window.confirm(options?.description || options || '确认继续？')));
  const SearchGlyph = () => h('svg', { width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('circle', { cx: 11, cy: 11, r: 7 }), h('path', { d: 'm16.5 16.5 4 4' }));
  const useDialogA11y = typeof useLegacyDialogA11y === 'function' ? useLegacyDialogA11y : () => {};

  function TaskComposer({ agents = [], onCancel, onCreated, onMessage }) {
    const now = React.useMemo(() => nextHourDate(), []);
    const initialTimeZone = React.useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', []);
    const [name, setName] = React.useState('');
    const [platform, setPlatform] = React.useState('wechat');
    const [agentId, setAgentId] = React.useState(0);
    const [content, setContent] = React.useState('');
    const [attachments, setAttachments] = React.useState([]);
    const [dailyLimit, setDailyLimit] = React.useState('30');
    const [scheduleKind, setScheduleKind] = React.useState('once');
    const [timeZone, setTimeZone] = React.useState(initialTimeZone);
    const [onceDate, setOnceDate] = React.useState(localDateValue(now));
    const [time, setTime] = React.useState(localTimeValue(now));
    const [weekdays, setWeekdays] = React.useState([isoWeekday(now)]);
    const [pickerOpen, setPickerOpen] = React.useState(false);
    const [contactQuery, setContactQuery] = React.useState('');
    const [contacts, setContacts] = React.useState([]);
    const [contactLoading, setContactLoading] = React.useState(false);
    const [contactError, setContactError] = React.useState('');
    const [typeOverrides, setTypeOverrides] = React.useState({});
    const [selected, setSelected] = React.useState([]);
    const [manualTitle, setManualTitle] = React.useState('');
    const [manualKind, setManualKind] = React.useState('private');
    const [dailyError, setDailyError] = React.useState('');
    const [formError, setFormError] = React.useState('');
    const [preview, setPreview] = React.useState(null);
    const [previewLoading, setPreviewLoading] = React.useState(false);
    const [previewError, setPreviewError] = React.useState('');
    const [previewRevision, setPreviewRevision] = React.useState(0);
    const [submitting, setSubmitting] = React.useState(false);
    const closing = React.useRef(false);
    const dialogRef = React.useRef(null);

    const platformAgents = React.useMemo(() => {
      const values = uniqueById((agents || []).filter(agent => {
        const platforms = agent?.supported_platforms || (agent?.platform ? [agent.platform] : []);
        return platforms.includes(platform) || agent.platform === platform;
      }));
      return values;
    }, [agents, platform]);

    React.useEffect(() => {
      const preferred = platformAgents.find(agent => agent.selected)?.id ?? platformAgents.find(agent => agent.id === agentId)?.id ?? platformAgents[0]?.id ?? 0;
      setAgentId(Number(preferred) || 0);
    }, [platform, platformAgents]);

    React.useEffect(() => {
      if (!pickerOpen) return undefined;
      let cancelled = false;
      const timer = window.setTimeout(async () => {
        setContactLoading(true);
        setContactError('');
        try {
          const query = contactQuery.trim();
          const result = await makeRequest(`/local/inbox?platform=${encodeURIComponent(platform)}&kind=all&query=${encodeURIComponent(query)}`);
          if (cancelled) return;
          setContacts(Array.isArray(result?.conversations) ? result.conversations : []);
        } catch (error) {
          if (!cancelled) {
            setContacts([]);
            setContactError(error.message || '本地会话读取失败');
          }
        } finally {
          if (!cancelled) setContactLoading(false);
        }
      }, contactQuery ? 180 : 0);
      return () => { cancelled = true; window.clearTimeout(timer); };
    }, [pickerOpen, contactQuery, platform]);

    function effectiveKind(row) {
      return typeOverrides[row.id] || row.kind || 'unknown';
    }

    function toggleContact(row) {
      const kind = effectiveKind(row);
      if (!['private', 'group'].includes(kind)) return;
      setSelected(current => current.some(item => item.key === row.id)
        ? current.filter(item => item.key !== row.id)
        : [...current, { key: row.id, title: safeText(row.title), kind }]);
      setFormError('');
    }

    function changeContactKind(row, kind) {
      setTypeOverrides(current => ({ ...current, [row.id]: kind }));
      setSelected(current => !['private', 'group'].includes(kind)
        ? current.filter(item => item.key !== row.id)
        : current.map(item => item.key === row.id ? { ...item, kind } : item));
      setFormError('');
    }

    function addManualContact() {
      const title = safeText(manualTitle, 120);
      if (!title || !['private', 'group'].includes(manualKind)) return;
      if (!selected.some(item => item.title === title)) setSelected(current => [...current, { key: `manual:${title}`, title, kind: manualKind, manual: true }]);
      setManualTitle('');
      setFormError('');
    }

    function removeContact(key) {
      setSelected(current => current.filter(item => item.key !== key));
    }

    function selectWeekdays(values) {
      const sorted = [...new Set(values.map(Number).filter(value => value >= 1 && value <= 7))].sort((a, b) => a - b);
      setWeekdays(sorted);
      setFormError('');
    }

    function toggleWeekday(value) {
      selectWeekdays(weekdays.includes(value) ? weekdays.filter(item => item !== value) : [...weekdays, value]);
    }

    function selectPreset(kind) {
      if (kind === 'daily') {
        setScheduleKind('weekly');
        selectWeekdays(WEEKDAYS.map(item => item.value));
        return;
      }
      if (kind === 'dailyMorning') {
        setScheduleKind('weekly');
        selectWeekdays(WEEKDAYS.map(item => item.value));
        setTime('09:00');
        return;
      }
      if (kind === 'workdays') {
        setScheduleKind('weekly');
        selectWeekdays([1, 2, 3, 4, 5]);
        return;
      }
      const date = new Date();
      if (kind === 'tomorrow') date.setDate(date.getDate() + 1);
      date.setHours(kind === 'tomorrow' ? 10 : date.getHours() + 1, kind === 'tomorrow' ? 0 : date.getMinutes(), 0, 0);
      setScheduleKind('once');
      setOnceDate(localDateValue(date));
      setTime(localTimeValue(date));
    }

    function scheduleValue() {
      const schedule = scheduleKind === 'weekly'
        ? { kind: 'weekly', weekdays: [...weekdays].sort((a, b) => a - b), time, timeZone }
        : { kind: 'once', weekdays: [], time, timeZone };
      const nextRun = scheduleKind === 'weekly' ? nextWeeklyRun(schedule.weekdays, schedule.time, new Date(), schedule.timeZone) : localDateTime(onceDate, time, schedule.timeZone);
      return { schedule, nextRun };
    }

    const { schedule, nextRun } = scheduleValue();
    const scheduleSignature = `${schedule.kind}|${schedule.timeZone}|${schedule.time}|${onceDate}|${schedule.weekdays.join(',')}`;

    React.useEffect(() => {
      let cancelled = false;
      setPreview(null);
      setPreviewError('');
      setPreviewLoading(true);
      if (schedule.kind === 'once' && (!nextRun || !Number.isFinite(nextRun.getTime()))) {
        setPreviewError('请选择有效的发送日期与时间；该时区不存在的时间无法创建计划。');
        setPreviewLoading(false);
        return () => { cancelled = true; };
      }
      makeRequest('/local/tasks/preview', 'POST', {
        schedule,
        scheduled_at: nextRun ? Math.floor(nextRun.getTime() / 1000) : undefined,
        time_zone_identifier: schedule.timeZone
      }).then(result => {
        if (cancelled) return;
        if (!result?.scheduled_at) throw new Error('本机没有返回下一次发送时间。');
        setPreview({ ...result, requestSignature: scheduleSignature });
      }).catch(error => {
        if (!cancelled) setPreviewError(error.message || '暂时无法计算下一次发送时间，请重试。');
      }).finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });
      return () => { cancelled = true; };
    // scheduleSignature is a stable serialization of the fields which affect the preview.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [scheduleSignature, previewRevision]);

    const parsedDailyLimit = Number(dailyLimit);
    const dailyLimitValid = Number.isInteger(parsedDailyLimit) && parsedDailyLimit >= 1 && parsedDailyLimit <= 500;
    const contents = [
      ...(content.trim() ? [{ kind: 'text', text: content.trim() }] : []),
      ...attachments.map(item => ({ kind: item.kind, resource_id: item.id }))
    ];
    const dirty = Boolean(name.trim() || content.trim() || selected.length || attachments.length || scheduleKind !== 'once' || onceDate !== localDateValue(now) || time !== localTimeValue(now) || timeZone !== initialTimeZone);
    const previewMatches = preview?.requestSignature === scheduleSignature;
    const previewNextRun = previewMatches && preview?.scheduled_at ? new Date(Number(preview.scheduled_at) * 1000) : null;
    const scheduleValid = Boolean(nextRun && (scheduleKind !== 'once' || nextRun.getTime() > Date.now()) && previewNextRun);
    const planLabel = scheduleKind === 'weekly'
      ? `${weekdays.length === 7 ? '每天' : weekdays.map(value => WEEKDAYS[value - 1].full).join('、')} ${time}`
      : `${onceDate} ${time}`;

    function validation() {
      const errors = {};
      if (!name.trim()) errors.name = '请填写任务名称。';
      if (!selected.length) errors.targets = '至少选择一个私聊或群聊对象。';
      if (!contents.length) errors.content = '请填写文字，或添加图片/文件。';
      if (!agentId) errors.agent = '当前平台没有可用 Agent，请先在 Agent 页面配置。';
      if (!dailyLimitValid) errors.dailyLimit = '请输入 1–500 的整数。';
      if (scheduleKind === 'weekly' && !weekdays.length) errors.schedule = '每周至少选择一天。';
      if (!scheduleValid) errors.schedule = scheduleKind === 'once' ? '单次计划必须是未来时间。' : '请填写有效的重复时间。';
      if (!previewMatches) errors.schedule = '请等待当前计划的时间计算完成。';
      if (previewLoading) errors.schedule = '正在计算下一次发送时间，请稍候。';
      if (previewError) errors.schedule = previewError;
      return errors;
    }

    async function addAttachment(kind) {
      try {
        const result = await window.lumaflow.uploadResource({ agentId: 0, purpose: 'task', kind, name: kind === 'image' ? '任务图片' : '任务文件', contentDescription: '', usageScenario: '', restrictions: '', versionOrExpiry: '' });
        if (result.message !== '已取消选择') onMessage?.(result.message);
        if (result.ok && result.resource) setAttachments(current => [...current, result.resource]);
      } catch (error) {
        onMessage?.(error.message || '附件添加失败');
      }
    }

    async function removeAttachment(resource) {
      try {
        const result = await window.lumaflow.deleteResource(resource.id);
        onMessage?.(result.message);
        if (result.ok) setAttachments(current => current.filter(item => item.id !== resource.id));
      } catch (error) {
        onMessage?.(error.message || '附件移除失败');
      }
    }

    async function cancel() {
      if (closing.current || submitting) return;
      if (dirty && !await confirm({ title: '放弃未保存的任务', description: '尚未创建的任务内容与附件将被放弃。', confirmLabel: '放弃任务' })) return;
      closing.current = true;
      try {
        await Promise.all(attachments.map(item => window.lumaflow.deleteResource(item.id).catch(() => undefined)));
        onCancel?.();
      } finally {
        closing.current = false;
      }
    }

    useDialogA11y('.lf-task-composer-dialog', '新建定时任务', cancel);

    async function submit(event) {
      event.preventDefault();
      if (submitting) return;
      const errors = validation();
      setDailyError(errors.dailyLimit || '');
      setFormError(Object.values(errors)[0] || '');
      if (Object.keys(errors).length) {
        focusFirstInvalid(dialogRef.current);
        return;
      }
      setSubmitting(true);
      try {
        await onCreated?.({
          name: name.trim(),
          platform,
          agent_id: Number(agentId),
          scheduled_at: Number(preview?.scheduled_at || Math.floor(nextRun.getTime() / 1000)),
          time_zone_identifier: schedule.timeZone,
          schedule,
          targets: selected.map(item => item.title),
          content_summary: content.trim(),
          contents,
          daily_limit: parsedDailyLimit
        });
      } catch (error) {
        setFormError(error.message || '任务创建失败，请检查后重试。');
        window.requestAnimationFrame(() => dialogRef.current?.querySelector('.lf-task-top-error')?.scrollIntoView({ block: 'nearest' }));
      } finally {
        setSubmitting(false);
      }
    }

    const displayedContacts = contacts.filter(row => row?.title);
    return h('div', { className: 'dialog-backdrop lf-task-composer-backdrop' },
      h('form', { ref: dialogRef, className: 'task-dialog desktop-task-dialog lf-task-composer-dialog', onSubmit: submit, noValidate: true },
        h('header', { className: 'lf-task-composer-header' },
          h('div', null, h('h3', null, '新建定时任务'), h('p', null, '选择好友或群聊，设定重复日期和发送时间。')),
          h('button', { type: 'button', onClick: () => void cancel(), disabled: submitting }, '取消')),
        h('div', { className: 'task-dialog-body lf-task-composer-body' },
          formError ? h('p', { className: 'lf-task-error lf-task-top-error', role: 'alert' }, formError) : null,
          h('section', { className: 'task-form-card lf-task-section' },
            h('div', { className: 'lf-task-section-heading' }, h('div', null, h('h4', null, '基本信息')), h('span', { className: 'lf-task-section-note' }, '平台与执行 Agent')),
            h('div', { className: 'lf-task-basic-grid' },
              h('label', { className: 'lf-task-field' }, h('span', null, '任务名称'), h('input', { value: name, maxLength: 120, placeholder: '例如：周一客户回访', onChange: event => setName(event.target.value), 'aria-invalid': Boolean(formError && !name.trim()) || undefined })),
              h('div', { className: 'lf-task-field' }, h('span', null, '发送平台'), h('div', { className: 'lf-task-platforms', role: 'group', 'aria-label': '发送平台' }, Object.entries(PLATFORM_LABELS).map(([value, label]) => h('button', { key: value, type: 'button', className: platform === value ? 'selected' : '', 'aria-pressed': platform === value, disabled: submitting, onClick: () => { setPlatform(value); setSelected([]); setTypeOverrides({}); } }, label)))),
              h('div', { className: 'lf-task-field lf-task-agent-field' }, h('span', null, '执行 Agent'), platformAgents.length ? h('div', { className: 'lf-task-agent-list', role: 'radiogroup', 'aria-label': '执行 Agent' }, platformAgents.map(agent => h('button', { key: agent.id, type: 'button', role: 'radio', 'aria-checked': Number(agentId) === Number(agent.id), className: Number(agentId) === Number(agent.id) ? 'selected' : '', onClick: () => setAgentId(Number(agent.id)), disabled: submitting }, h('strong', null, agent.name || `Agent ${agent.id}`), agent.selected ? h('small', null, '已选') : null))) : h('p', { className: 'lf-task-inline-empty' }, '当前平台暂无可用 Agent'))),
          ),
          h('section', { className: 'task-form-card lf-task-section' },
            h('div', { className: 'lf-task-section-heading' }, h('div', null, h('h4', null, '发送对象')), h('button', { type: 'button', className: 'lf-task-section-action', onClick: () => { setPickerOpen(value => !value); setContactError(''); }, disabled: submitting }, pickerOpen ? '收起选择器' : '选择本地会话')),
            h('p', { className: 'lf-task-help' }, '从已识别会话中搜索、多选，或手动补充完整名称。'),
            selected.length ? h('div', { className: 'lf-task-chips', 'aria-label': '已选发送对象' }, selected.map(item => h('button', { type: 'button', key: item.key, className: 'lf-task-chip', onClick: () => removeContact(item.key), 'aria-label': `移除 ${item.title}` }, h('strong', null, item.title), h('span', null, item.kind === 'group' ? '群聊' : '私聊'), h('b', null, '×')))) : h('div', { className: 'lf-task-empty-selection' }, '尚未选择发送对象'),
            pickerOpen ? h('div', { className: 'lf-task-recipient-picker', role: 'region', 'aria-label': '选择发送对象' },
              h('div', { className: 'lf-task-picker-toolbar' }, h('label', { className: 'lf-task-search' }, h(SearchGlyph), h('input', { type: 'search', value: contactQuery, placeholder: '搜索客户、群名或发言人', 'aria-label': '搜索本地会话', onChange: event => setContactQuery(event.target.value) })), h('button', { type: 'button', className: 'lf-task-clear', onClick: () => setSelected([]), disabled: !selected.length }, '清空已选')),
              h('div', { className: 'lf-task-manual-row' }, h('input', { value: manualTitle, maxLength: 120, placeholder: '找不到？手动补充完整备注或群名', 'aria-label': '手动补充发送对象', onChange: event => setManualTitle(event.target.value), onKeyDown: event => { if (event.key === 'Enter') { event.preventDefault(); addManualContact(); } } }), h('select', { value: manualKind, 'aria-label': '手动对象类型', onChange: event => setManualKind(event.target.value) }, h('option', { value: 'private' }, '私聊'), h('option', { value: 'group' }, '群聊')), h('button', { type: 'button', onClick: addManualContact, disabled: !manualTitle.trim() }, '加入')),
              contactError ? h('p', { className: 'lf-task-error', role: 'alert' }, contactError) : contactLoading ? h('p', { className: 'lf-task-picker-status', role: 'status', 'aria-live': 'polite' }, '正在读取本机已识别会话…') : displayedContacts.length ? h('div', { className: 'lf-task-contact-list' }, displayedContacts.map(row => {
                const kind = effectiveKind(row), picked = selected.some(item => item.key === row.id);
                return h('div', { key: row.id, className: `lf-task-contact-row${picked ? ' selected' : ''}` }, h('label', null, h('input', { type: 'checkbox', checked: picked, disabled: !['private', 'group'].includes(kind) || submitting, onChange: () => toggleContact(row), 'aria-label': `选择 ${row.title}` }), h('span', null, h('strong', null, row.title), h('small', null, row.accountLabel ? `${row.accountLabel} · ` : '', kind === 'private' ? '私聊' : kind === 'group' ? '群聊' : '待识别'))), h('select', { value: kind, 'aria-label': `${row.title}会话类型`, onChange: event => changeContactKind(row, event.target.value), disabled: submitting }, h('option', { value: 'unknown' }, '待识别'), h('option', { value: 'private' }, '私聊'), h('option', { value: 'group' }, '群聊')));
              })) : h('p', { className: 'lf-task-picker-empty', role: 'status' }, contactQuery ? '没有匹配的本地会话。可手动补充对象。' : '尚无可用的本机会话记录。可手动补充对象。')
            ) : null,
            null),
          h('section', { className: 'task-form-card lf-task-section' },
            h('div', { className: 'lf-task-section-heading' }, h('div', null, h('h4', null, '重复与发送时间')), h('label', { className: 'lf-task-zone-field' }, h('span', null, '时区'), h('select', { value: timeZone, 'aria-label': '计划时区', onChange: event => setTimeZone(event.target.value), disabled: submitting }, uniqueById([[initialTimeZone, `本机时区（${initialTimeZone}）`], ...COMMON_TIME_ZONES].map(([value, label]) => ({ id: value, value, label }))).map(zone => h('option', { key: zone.id, value: zone.value }, zone.label))))),
            h('div', { className: 'lf-task-repeat-switch', role: 'group', 'aria-label': '重复方式' }, h('button', { type: 'button', className: scheduleKind === 'once' ? 'selected' : '', 'aria-pressed': scheduleKind === 'once', onClick: () => setScheduleKind('once'), disabled: submitting }, '单次'), h('button', { type: 'button', className: scheduleKind === 'weekly' ? 'selected' : '', 'aria-pressed': scheduleKind === 'weekly', onClick: () => setScheduleKind('weekly'), disabled: submitting }, '每周重复')),
            scheduleKind === 'weekly' ? h(Fragment, null, h('div', { className: 'lf-task-weekdays', role: 'group', 'aria-label': '选择每周发送日' }, WEEKDAYS.map(day => h('button', { type: 'button', key: day.value, className: weekdays.includes(day.value) ? 'selected' : '', 'aria-label': day.full, 'aria-pressed': weekdays.includes(day.value), onClick: () => toggleWeekday(day.value), disabled: submitting }, day.label))), h('div', { className: 'lf-task-schedule-shortcuts' }, h('button', { type: 'button', onClick: () => selectPreset('daily'), disabled: submitting }, '每天'), h('button', { type: 'button', onClick: () => selectPreset('workdays'), disabled: submitting }, '工作日')), h('label', { className: 'lf-task-time-field' }, h('span', null, '每天在'), h('input', { type: 'time', value: time, onChange: event => setTime(event.target.value), 'aria-label': '每周发送时间', disabled: submitting }))) : h('div', { className: 'lf-task-once-grid' }, h('label', { className: 'lf-task-time-field' }, h('span', null, '发送日期'), h('input', { type: 'date', value: onceDate, onChange: event => setOnceDate(event.target.value), 'aria-label': '单次发送日期', disabled: submitting })), h('label', { className: 'lf-task-time-field' }, h('span', null, '发送时间'), h('input', { type: 'time', value: time, onChange: event => setTime(event.target.value), 'aria-label': '单次发送时间', disabled: submitting }))),
            h('div', { className: 'lf-task-time-presets', role: 'group', 'aria-label': '时间快捷方式' }, h('button', { type: 'button', onClick: () => selectPreset('hour'), disabled: submitting }, '1 小时后'), h('button', { type: 'button', onClick: () => selectPreset('tomorrow'), disabled: submitting }, '明天上午 10:00'), h('button', { type: 'button', onClick: () => selectPreset('daily'), disabled: submitting }, '每天（保留时间）'), h('button', { type: 'button', onClick: () => selectPreset('dailyMorning'), disabled: submitting }, '每天 09:00')),
            previewLoading ? h('p', { className: 'lf-task-picker-status', role: 'status', 'aria-live': 'polite' }, '正在按所选时区计算下一次发送时间…') : previewError ? h('div', { className: 'lf-task-preview-error' }, h('p', { className: 'lf-task-error', role: 'alert' }, previewError), h('button', { type: 'button', onClick: () => setPreviewRevision(value => value + 1), disabled: submitting }, '重试计算')) : h('p', { className: 'lf-task-help' }, '按所选 IANA 时区保存；远程电脑运行时仍以这里显示的时区为准。')),
          h('section', { className: 'task-form-card lf-task-section' },
            h('div', { className: 'lf-task-section-heading' }, h('div', null, h('h4', null, '发送内容')), h('span', { className: 'lf-task-section-note' }, '文字、图片或文件')),
            h('textarea', { rows: 4, value: content, maxLength: 10000, placeholder: '例如：您好，这是本月的产品资料，欢迎随时联系我。', onChange: event => setContent(event.target.value), 'aria-label': '任务发送内容', 'aria-invalid': Boolean(formError && !contents.length) || undefined, disabled: submitting }),
            attachments.length ? h('div', { className: 'lf-task-attachments' }, attachments.map(item => h('div', { key: item.id }, h('span', null, item.file_name || '附件'), h('small', null, item.size ? `${Math.max(1, Math.ceil(item.size / 1024))} KB` : ''), h('button', { type: 'button', 'aria-label': `移除 ${item.file_name || '附件'}`, onClick: () => void removeAttachment(item), disabled: submitting }, '×')))) : null,
            h('div', { className: 'lf-task-attachment-actions' }, h('button', { type: 'button', onClick: () => void addAttachment('image'), disabled: submitting }, '添加图片'), h('button', { type: 'button', onClick: () => void addAttachment('file'), disabled: submitting }, '添加文件')),
            h('div', { className: 'lf-task-limit-row' }, h('label', { className: 'lf-task-time-field' }, h('span', null, '每日上限'), h('input', { type: 'number', min: '1', max: '500', step: '1', value: dailyLimit, onChange: event => { setDailyLimit(event.target.value); setDailyError(''); }, 'aria-invalid': Boolean(dailyError), 'aria-label': '每日发送对象上限', disabled: submitting })), h('span', { className: dailyError ? 'lf-task-error' : '' }, dailyError || '用于限制每天主动触达对象数量')))),
        h('footer', { className: 'lf-task-composer-footer' }, h('div', { className: 'lf-task-plan-summary', role: 'status', 'aria-live': 'polite' }, h('strong', null, scheduleKind === 'weekly' ? '重复计划' : '单次计划'), h('span', null, `${planLabel} · ${previewNextRun ? formatNextRun(previewNextRun, time, schedule.timeZone) : previewLoading ? '正在计算下次时间…' : '下次时间待计算'}`)), h('div', { className: 'lf-task-footer-actions' }, h('button', { type: 'button', className: 'lf-task-cancel-button', onClick: () => void cancel(), disabled: submitting }, '取消'), h('button', { type: 'submit', className: 'desktop-primary-button lf-task-submit', disabled: submitting || previewLoading || Boolean(previewError) || !previewMatches }, submitting ? '正在保存…' : '创建并计划')))
      )
    );
  }

  return TaskComposer;
}

export function formatTaskPlan(task) {
  const zone = task.schedule?.timeZone || task.time_zone_identifier || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const next = new Intl.DateTimeFormat('zh-CN', { timeZone: zone, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(task.scheduled_at * 1000));
  if (task.schedule?.kind !== 'weekly') return `单次 ${next} · ${zone}`;
  const days = task.schedule.weekdays || [];
  const repeat = days.length === 7 ? '每天' : days.length === 5 && [1,2,3,4,5].every(day => days.includes(day)) ? '工作日' : days.map(day => WEEKDAYS[day - 1]?.full).filter(Boolean).join('、');
  return `${repeat} ${task.schedule.time} · 下次 ${next} · ${zone}`;
}

export { WEEKDAYS };
