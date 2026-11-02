import { loadVideo, sampleVideo } from './recording.mjs';

export function createTeachingComponents(ui, recorder) {
  const { React, h, api, request, upload, unwrap, formatBytes, time, Icon, Button, Modal, AgentSelect, confirmAction } = ui;
  const useRecording = () => { const [value, setValue] = React.useState(recorder.snapshot()); React.useEffect(() => recorder.subscribe(setValue), []); return value; };
  function RecordingBar() {
    const state = useRecording();
    if (state.phase === 'idle') return null;
    return h('div', { className: 'lf-recording-bar', 'data-luma-teaching-ui': true, role: 'status', 'aria-live': 'polite' },
      h('span', { className: 'lf-live-dot ' + (state.paused ? 'paused' : '') }),
      h('strong', null, state.phase === 'recording' ? state.mode === 'manual' ? '本页步骤记录' : state.paused ? '录屏已暂停' : '正在录制示教' : state.phase === 'preparing' ? '等待录制画面' : state.phase === 'saving' ? '正在保存示教' : '示教尚未保存'),
      h('span', null, time(state.elapsed / 1000)), h('span', null, state.steps + ' 个按钮步骤'),
      h('div', { className: 'lf-actions' }, state.phase === 'recording' ? [h(Button, { key: 'pause', onClick: recorder.pause }, state.paused ? '继续录制' : '暂停录制'), h(Button, { key: 'stop', danger: true, onClick: recorder.stop }, '停止并保存')] :
        state.phase === 'error' ? [h('span', { key: 'error', className: 'lf-error-inline' }, state.message), h(Button, { key: 'retry', onClick: () => recorder.retry()?.catch(() => {}) }, '重试保存'), h(Button, { key: 'discard', onClick: async () => { if (await confirmAction({ title: '放弃未保存的示教', description: '本次尚未保存的录屏与步骤会被清除。', confirmLabel: '放弃录制' })) recorder.discard(); } }, '放弃录制')] : h('span', null, state.message)));
  }
  function LessonEditor({ lesson: initial, onClose, onChanged }) {
    const [lesson, setLesson] = React.useState(initial), [title, setTitle] = React.useState(initial.title), [goal, setGoal] = React.useState(initial.goal);
    const [steps, setSteps] = React.useState(initial.steps), [reviewed, setReviewed] = React.useState(false), [dirty, setDirty] = React.useState(false);
    const [busy, setBusy] = React.useState(''), [error, setError] = React.useState(''), [notice, setNotice] = React.useState(''), [media, setMedia] = React.useState(null), [cursor, setCursor] = React.useState(-1);
    const video = React.useRef(null);
    React.useEffect(() => {
      if (!initial.hasVideo) return;
      let active = true, objectUrl;
      api.localWorkspaceReadVideo(initial.id).then(unwrap).then(result => {
        if (!active) return;
        const blob = new Blob([result.bytes], { type: result.type }); objectUrl = URL.createObjectURL(blob); setMedia({ blob, url: objectUrl });
      }).catch(failure => { if (active) setError(failure.message); });
      return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
    }, [initial.id]);
    const edited = () => { setDirty(true); setReviewed(false); setNotice(''); };
    const updateStep = (id, patch) => { setSteps(current => current.map(step => step.id === id ? { ...step, ...patch } : step)); edited(); };
    const canClose = () => !dirty || confirmAction({ title: '放弃未保存的修改', description: '示教名称、目标和步骤的未保存修改会被放弃。', confirmLabel: '放弃修改' });
    async function save(active = false) {
      setBusy('正在保存步骤…'); setError('');
      try {
        const result = await request('/local/teaching/' + lesson.id, 'PUT', { title, goal, steps, reviewed, status: active ? 'active' : 'draft' });
        setLesson(result.lesson); setSteps(result.lesson.steps); setDirty(false); setReviewed(false);
        setNotice(active ? '已启用为此 Agent 的步骤参考；桌面操作仍由人工执行。' : '草稿已保存，可继续核对。'); await onChanged();
      } catch (failure) { setError(failure.message); }
      finally { setBusy(''); }
    }
    async function analyze() {
      if (!media) return;
      if (dirty && !await confirmAction({ title: '重新分析录屏', description: '新的分析结果将替换尚未保存的步骤修改。', confirmLabel: '继续分析' })) return;
      setBusy('正在从已保存的录屏抽取画面…'); setError(''); setNotice('');
      try {
        const frames = await sampleVideo(media.blob, lesson.durationMs / 1000);
        setBusy('正在使用云模型分析 ' + frames.length + ' 个时间点，可能需要等待…');
        const result = await request('/local/teaching/' + lesson.id + '/analyze', 'POST', { frames, videoSha256: lesson.videoSha256 });
        setLesson(result.lesson); setSteps(result.lesson.steps); setTitle(result.lesson.title); setGoal(result.lesson.goal); setReviewed(false); setDirty(false); setCursor(-1);
        setNotice('分析结果已保存为草稿。请结合视频核对步骤，修正后再启用。'); await onChanged();
      } catch (failure) { setError(failure.message); }
      finally { setBusy(''); }
    }
    function rehearse(index) {
      setCursor(index); const step = steps[index];
      if (video.current && step) video.current.currentTime = step.time;
    }
    async function exportFile(kind) {
      setBusy('等待选择保存位置…'); setError('');
      try { const result = unwrap(await api.localWorkspaceSaveFile({ kind, id: lesson.id, name: lesson.title + (kind === 'video' ? lesson.mimeType === 'video/mp4' ? '.mp4' : '.webm' : '.json') })); if (!result.canceled) setNotice('文件已保存。'); }
      catch (failure) { setError(failure.message); } finally { setBusy(''); }
    }
    return h(Modal, { title: '操作示教详情', wide: true, onClose, onBeforeClose: canClose, busy: Boolean(busy) },
      h('div', { className: 'lf-teaching-editor-grid' },
        h('div', { className: 'lf-video-column' }, lesson.hasVideo ? media ? h('video', { controls: true, src: media.url, ref: video, className: 'lf-video-player', 'aria-label': '已保存的示教录屏' }) : h('div', { className: 'lf-video-empty' }, '正在读取本机录屏…') : h('div', { className: 'lf-video-empty' }, h(Icon, { name: 'steps', size: 36 }), '此记录只保存步骤，没有录屏'),
          h('div', { className: 'lf-actions' }, lesson.hasVideo ? h(Button, { primary: true, onClick: () => analyze(), disabled: Boolean(busy) || !media }, '分析录屏并优化操作') : null,
            lesson.hasVideo ? h(Button, { disabled: Boolean(busy), onClick: () => exportFile('video') }, '导出录屏') : null,
            h(Button, { disabled: Boolean(busy), onClick: () => exportFile('steps') }, '导出步骤')),
          h('p', { className: 'lf-footnote' }, '分析会从此录屏抽取最多6个时间点，发送给当前配置的云模型。它只能判断抽帧可见的操作，不代表完整理解视频或训练模型。'),
          lesson.analysis ? h('div', { className: 'lf-analysis-summary' }, h('span', { className: 'lf-eyebrow' }, '已保存的真实分析结果'), h('p', null, lesson.analysis.summary),
            h('small', null, lesson.analysis.model + ' · ' + new Date(lesson.analysis.at).toLocaleString('zh-CN')),
            lesson.analysis.improvements?.length ? h('ul', null, lesson.analysis.improvements.map((item, index) => h('li', { key: index }, item))) : null) : null),
        h('fieldset', { className: 'lf-step-column', disabled: Boolean(busy) }, h('label', { className: 'lf-field' }, h('span', null, '示教名称'), h('input', { value: title, onChange: event => { setTitle(event.target.value); edited(); }, maxLength: 180 })),
          h('label', { className: 'lf-field' }, h('span', null, '希望完成的目标'), h('textarea', { value: goal, rows: 2, onChange: event => { setGoal(event.target.value); edited(); }, placeholder: '例如：查找客户产品资料，并核对后回复' })),
          h('div', { className: 'lf-section-heading' }, h('h3', null, '操作步骤'), h('div', { className: 'lf-actions' }, h(Button, { disabled: !steps.length || Boolean(busy), onClick: () => rehearse(0) }, '逐步演练'), h(Button, { disabled: Boolean(busy) || steps.length >= 240, onClick: () => { setSteps(current => [...current, { id: crypto.randomUUID(), title: '', action: '', time: 0, expected: '', needsConfirmation: false }]); edited(); } }, '添加步骤'))),
          cursor >= 0 && steps[cursor] ? h('div', { className: 'lf-rehearsal', role: 'status' }, h('strong', null, `第 ${cursor + 1} 步 · ${steps[cursor].title}`), h('p', null, steps[cursor].action), h('small', null, steps[cursor].needsConfirmation ? '此步骤需要人工确认，不会自动点击。' : '已定位录屏时间，请由你完成或核对操作。'),
            h('div', { className: 'lf-actions' }, h(Button, { disabled: cursor === 0, onClick: () => rehearse(cursor - 1) }, '上一步'), h(Button, { disabled: cursor >= steps.length - 1, onClick: () => rehearse(cursor + 1) }, '下一步'))) : null,
          !steps.length ? h('div', { className: 'lf-empty compact' }, '还没有步骤。可以先分析录屏，或手工添加并核对。') : h('ol', { className: 'lf-step-list' }, steps.map((step, index) => h('li', { key: step.id, className: cursor === index ? 'selected' : '' },
            h('div', { className: 'lf-step-heading' }, h('strong', null, String(index + 1).padStart(2, '0')), h('input', { value: step.title, placeholder: '步骤名称', 'aria-label': '步骤' + (index + 1) + '名称', onChange: event => updateStep(step.id, { title: event.target.value }) }),
              h('button', { type: 'button', className: 'lf-step-remove', onClick: () => { setSteps(current => current.filter(item => item.id !== step.id)); edited(); }, 'aria-label': '移除步骤' + (index + 1) }, '×')),
            h('textarea', { value: step.action, rows: 2, placeholder: '具体操作', 'aria-label': '步骤' + (index + 1) + '操作', onChange: event => updateStep(step.id, { action: event.target.value }) }),
            h('div', { className: 'lf-step-meta' }, h('label', null, '视频秒数 ', h('input', { type: 'number', min: 0, max: 180, step: .1, value: step.time, onChange: event => updateStep(step.id, { time: Number(event.target.value) }) })),
              h('label', null, h('input', { type: 'checkbox', checked: step.needsConfirmation, onChange: event => updateStep(step.id, { needsConfirmation: event.target.checked }) }), '需要人工确认')),
            step.expected ? h('small', null, '预期 / 核对：' + step.expected) : null))))),
      busy ? h('div', { className: 'lf-notice', role: 'status' }, h('span', { className: 'lf-spinner' }), busy) : notice ? h('div', { className: 'lf-notice', role: 'status' }, notice) : null,
      error ? h('div', { className: 'lf-error', role: 'alert' }, error) : null,
      h('label', { className: 'lf-review-check' }, h('input', { type: 'checkbox', checked: reviewed, disabled: Boolean(busy) || !steps.length, onChange: event => setReviewed(event.target.checked) }), '我已核对步骤与原始录屏，确认可作为此 Agent 的操作参考'),
      h('div', { className: 'lf-modal-actions' }, h('span', { className: 'lf-footnote', role: 'status' }, dirty ? '有未保存的修改' : lesson.status === 'active' ? '已启用参考；修改后需重新核对' : '待核对草稿 · 不自动执行操作'),
        h(Button, { disabled: Boolean(busy), onClick: () => save(false) }, '保存草稿'), h(Button, { primary: true, disabled: Boolean(busy) || !reviewed || !steps.length, onClick: () => save(true) }, '核对后启用')));
  }
  function TeachingCard({ agents = [] }) {
    const unique = [...new Map(agents.map(agent => [agent.id, agent])).values()];
    const [agentId, setAgentId] = React.useState(unique[0]?.id || 0), [lessons, setLessons] = React.useState([]), [setup, setSetup] = React.useState(null), [editor, setEditor] = React.useState(null);
    const [busy, setBusy] = React.useState(''), [error, setError] = React.useState(''), [notice, setNotice] = React.useState('');
    const recording = useRecording(), importInput = React.useRef(null);
    React.useEffect(() => { if (!agentId && unique.length) setAgentId(unique[0].id); }, [agents]);
    async function reload() { if (!agentId) return; try { setLessons((await request('/local/teaching?agent_id=' + agentId)).lessons); } catch (failure) { setError(failure.message); } }
    React.useEffect(() => { void reload(); }, [agentId, recording.savedId]);
    async function openSetup() {
      setError(''); setNotice(''); setSetup({ title: '新的操作示教', goal: '', mode: 'screen', sources: [], selected: '' });
      try { const data = unwrap(await api.localTeachingSources()); setSetup(current => current ? { ...current, sources: data.sources } : null); }
      catch (failure) { setError(failure.message); setSetup(current => current ? { ...current, mode: 'manual', sourceError: failure.message } : null); }
    }
    async function begin() {
      setBusy('正在准备录制…'); setError('');
      try { await recorder.start({ agentId, title: setup.title.trim(), goal: setup.goal.trim(), mode: setup.mode, sourceId: setup.selected }); setSetup(null); }
      catch (failure) { setError('录制未开始：' + failure.message); }
      finally { setBusy(''); }
    }
    async function importVideo(file) {
      if (!file || !agentId) return;
      setBusy('正在读取录屏…'); setError('');
      try {
        if (file.size > 25 * 1024 * 1024) throw new Error('录屏需在25MB以内');
        const loaded = await loadVideo(file); const durationMs = Math.round(loaded.duration * 1000); loaded.dispose();
        const result = await upload({ kind: 'teaching', agentId, title: file.name.replace(/\.[^.]+$/, ''), goal: '', durationMs, name: file.name, type: file.type, bytes: await file.arrayBuffer(), steps: [] });
        await reload(); setEditor(result.lesson); setNotice('录屏已保存在本机，可以开始分析。');
      } catch (failure) { setError(failure.message); }
      finally { setBusy(''); if (importInput.current) importInput.current.value = ''; }
    }
    async function openLast() {
      setError('');
      if (!lessons.length) { setNotice('还没有保存的示教。请先录制一段，或导入已有录屏。'); return; }
      const selected = lessons.find(lesson => lesson.hasVideo) || lessons[0]; setEditor(selected);
    }
    async function remove(lesson) {
      if (!await confirmAction({ title: '移除操作示教', description: '“' + lesson.title + '”的步骤与本机录屏将被删除。', confirmLabel: '移除示教' })) return;
      setBusy('正在移除示教…'); setError('');
      try { await request('/local/teaching/' + lesson.id, 'DELETE'); await reload(); setNotice('示教已移除。'); }
      catch (failure) { setError(failure.message); } finally { setBusy(''); }
    }
    return h('section', { className: 'lf-teaching-section', 'aria-label': '操作示教' },
      h('div', { className: 'lf-teaching-entry-grid' },
        h('article', { className: 'lf-teaching-entry' }, h('div', { className: 'lf-section-heading' }, h('span', { className: 'lf-eyebrow' }, '操作示教'), h('span', { className: 'lf-icon-tile' }, h(Icon, { name: 'video' }))),
          h('h3', null, '录制操作，整理可复用步骤'), h('p', null, '选择窗口完成一次示范，保存录屏与步骤。核对后供 Agent 参考，也可导出分享。'),
          h('div', { className: 'lf-actions' }, h(Button, { primary: true, onClick: () => openSetup(), disabled: Boolean(busy) || recording.phase !== 'idle' || !agentId }, h(Icon, { name: 'video', size: 17 }), '开始录屏示教'),
            h(Button, { onClick: () => importInput.current.click(), disabled: Boolean(busy) || !agentId }, '导入已有录屏')),
          h('input', { ref: importInput, type: 'file', accept: '.webm,.mp4,video/webm,video/mp4', hidden: true, 'aria-label': '导入示教录屏', onChange: event => void importVideo(event.target.files?.[0]) }),
          h('p', { className: 'lf-teaching-state' }, lessons.length ? `已保存 ${lessons.length} 份示教，${lessons.filter(lesson => lesson.status === 'active').length} 份已核对启用。` : '还没有操作示教卡。先录一段短流程，保存步骤后再决定是否启用。'),
          h(Button, { onClick: () => openLast(), disabled: Boolean(busy) || !lessons.length }, '分析已保存的录屏并优化操作')),
        h('aside', { className: 'lf-teaching-notes' }, h('span', { className: 'lf-eyebrow' }, '从示范到参考'), h('h3', null, '先留下过程，再核对做法'),
          h('ol', null, [['选择录制画面', '只录制你确认的窗口或屏幕，最长3分钟。'], ['整理操作顺序', '保存本页按钮步骤，或用云模型分析视频抽帧。'], ['核对后启用', '步骤作为该 Agent 的参考，发送与付款等操作由人工确认。']].map(([label, description], index) => h('li', { key: label }, h('span', null, String(index + 1).padStart(2, '0')), h('div', null, h('strong', null, label), h('p', null, description))))))),
      h('div', { className: 'lf-teaching-list-heading' }, h('h3', null, '已保存的示教'), h(AgentSelect, { agents: unique, value: agentId, onChange: setAgentId, disabled: Boolean(busy) || recording.phase !== 'idle' })),
      busy || recording.message ? h('div', { className: 'lf-notice', role: 'status' }, busy || recording.message) : notice ? h('div', { className: 'lf-notice', role: 'status' }, notice) : null,
      error ? h('div', { className: 'lf-error', role: 'alert' }, error) : null,
      lessons.length ? h('div', { className: 'lf-lesson-list' }, lessons.map(lesson => h('article', { key: lesson.id }, h('span', { className: 'lf-icon-tile' }, h(Icon, { name: lesson.hasVideo ? 'video' : 'steps' })),
        h('div', { className: 'lf-lesson-summary' }, h('strong', null, lesson.title), h('p', null, (lesson.hasVideo ? time(lesson.durationMs / 1000) + ' · ' + formatBytes(lesson.videoBytes) : '仅步骤') + ' · ' + lesson.steps.length + ' 步 · ' + new Date(lesson.updatedAt).toLocaleDateString('zh-CN'))),
        h('span', { className: 'lf-pill ' + (lesson.status !== 'active' ? 'muted' : '') }, lesson.status === 'active' ? '已启用参考' : lesson.analysis ? '分析待核对' : '草稿'),
        h(Button, { disabled: Boolean(busy), onClick: () => setEditor(lesson) }, '查看与编辑'), h(Button, { danger: true, disabled: Boolean(busy), onClick: () => remove(lesson) }, '移除')))) : h('p', { className: 'lf-empty compact' }, '录制或导入后，示教记录会保存在这里。'),
      setup ? h(Modal, { title: '录屏示教设置', wide: true, onClose: () => setSetup(null), busy: Boolean(busy) },
        h('div', { className: 'lf-form-two' }, h('label', { className: 'lf-field' }, h('span', null, '示教名称'), h('input', { value: setup.title, maxLength: 180, onChange: event => setSetup({ ...setup, title: event.target.value }) })),
          h('label', { className: 'lf-field' }, h('span', null, '希望完成的目标'), h('input', { value: setup.goal, placeholder: '例如：查产品、核对规格，再整理答复', onChange: event => setSetup({ ...setup, goal: event.target.value }) }))),
        h('div', { className: 'lf-mode-options' }, h('label', null, h('input', { type: 'radio', name: 'teaching-mode', checked: setup.mode === 'screen', onChange: () => setSetup({ ...setup, mode: 'screen' }) }), '录制所选画面与本页步骤'),
          h('label', null, h('input', { type: 'radio', name: 'teaching-mode', checked: setup.mode === 'manual', onChange: () => setSetup({ ...setup, mode: 'manual' }) }), '仅记录本页按钮步骤')),
        setup.mode === 'screen' ? h('div', { className: 'lf-source-picker', 'aria-label': '选择录制画面' }, setup.sources.length ? setup.sources.map(source => h('button', { type: 'button', key: source.id, className: setup.selected === source.id ? 'selected' : '', onClick: () => setSetup({ ...setup, selected: source.id }), 'aria-pressed': setup.selected === source.id }, h('img', { src: source.thumbnail, alt: '' }), h('span', null, source.name))) : h('p', { className: 'lf-empty' }, setup.sourceError || '正在读取可录制窗口…')) : h('div', { className: 'lf-notice' }, '只保存此 LumaFlow 窗口中点击的按钮名称与时间，不读取输入框，也不生成视频。'),
        h('p', { className: 'lf-footnote' }, '录屏会包含所选画面的可见内容，不录制声音。只有点击“分析录屏”时，才会将视频抽帧发送给你配置的云模型。'),
        h('div', { className: 'lf-modal-actions' }, h(Button, { dismiss: true, onClick: () => setSetup(null), disabled: Boolean(busy) }, '取消'), h(Button, { primary: true, disabled: Boolean(busy) || !setup.title.trim() || setup.mode === 'screen' && !setup.selected, onClick: () => begin() }, busy || (setup.mode === 'manual' ? '开始记录步骤' : '开始录制')))) : null,
      editor ? h(LessonEditor, { lesson: editor, onClose: () => setEditor(null), onChanged: reload }) : null);
  }
  return { TeachingCard, RecordingBar };
}
