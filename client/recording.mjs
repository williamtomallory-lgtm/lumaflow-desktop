export function createRecorder(ui) {
  const { api, unwrap, request, upload } = ui;
  let state = { phase: 'idle', elapsed: 0, steps: 0, paused: false, message: '' };
  let session = null;
  const listeners = new Set();
  const notify = patch => { state = { ...state, ...patch }; if (patch.phase && api.localBackgroundRecording) void api.localBackgroundRecording(state.phase !== 'idle').catch(() => {}); for (const listener of listeners) listener(state); };
  const elapsed = () => session ? Math.max(0, (session.pausedAt || performance.now()) - session.startedAt - session.pauseDuration) : 0;
  const cleanupCapture = current => {
    clearInterval(current.timer); document.removeEventListener('click', current.onClick, true);
    current.stream?.getTracks().forEach(track => track.stop());
  };
  async function persist(current, blob) {
    current.blob = blob; notify({ phase: 'saving', message: '正在保存录屏与步骤…' });
    try {
      const payload = { agentId: current.agentId, title: current.title, goal: current.goal, durationMs: current.duration, steps: current.events };
      const result = blob ? await upload({ ...payload, kind: 'teaching', name: current.title + '.webm', type: blob.type, bytes: await blob.arrayBuffer() })
        : await request('/local/teaching', 'POST', { agent_id: current.agentId, title: current.title, goal: current.goal, steps: current.events, duration_ms: current.duration });
      session = null; notify({ phase: 'idle', elapsed: 0, paused: false, steps: 0, savedId: result.lesson.id, message: blob ? '录屏与步骤已保存为草稿。' : '本页步骤已保存，未录制视频。' });
      return result.lesson;
    } catch (error) { notify({ phase: 'error', message: '保存失败：' + error.message + '。本次录屏仍保留在窗口中，可重试保存。' }); throw error; }
  }
  function stop() {
    if (!session || session.stopping) return;
    const current = session; current.stopping = true; current.duration = Math.min(180000, elapsed());
    clearInterval(current.timer); document.removeEventListener('click', current.onClick, true);
    notify({ phase: 'saving', message: '录制结束，正在保存…' });
    if (current.recorder?.state !== 'inactive' && current.recorder) current.recorder.stop();
    else { cleanupCapture(current); void persist(current, null).catch(() => {}); }
  }
  async function start(options) {
    if (state.phase !== 'idle') throw new Error('请先结束或保存当前示教');
    notify({ phase: 'preparing', elapsed: 0, steps: 0, message: '等待选择的录制画面…' });
    let stream;
    try {
      if (api.localBackgroundRecording) await api.localBackgroundRecording(true);
      if (options.mode !== 'manual') {
        unwrap(await api.localTeachingSelectSource(options.sourceId));
        stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 10, max: 15 }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      }
      const current = { ...options, stream, startedAt: performance.now(), pauseDuration: 0, pausedAt: 0, events: [], chunks: [], bytes: 0, stopping: false };
      session = current;
      current.onClick = event => {
        if (state.phase !== 'recording' || current.pausedAt || current.events.length >= 240) return;
        const target = event.target.closest('button,a,[role="tab"]');
        if (!target || target.closest('[data-luma-teaching-ui]')) return;
        const label = (target.getAttribute('aria-label') || target.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 140);
        if (!label) return;
        current.events.push({ title: label, action: '点击“' + label + '”', time: elapsed() / 1000, expected: '需结合录屏核对', needsConfirmation: /发送|删除|支付|付款|提交|发布/.test(label) });
        notify({ steps: current.events.length });
        if (current.events.length >= 240) stop();
      };
      document.addEventListener('click', current.onClick, true);
      if (stream) {
        const mimeType = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(type => MediaRecorder.isTypeSupported(type));
        const recorder = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), videoBitsPerSecond: 900000 }); current.recorder = recorder;
        recorder.ondataavailable = event => {
          if (event.data?.size) { current.chunks.push(event.data); current.bytes += event.data.size; if (current.bytes > 24 * 1024 * 1024 && !current.stopping) stop(); }
        };
        recorder.onstop = () => { cleanupCapture(current); const blob = new Blob(current.chunks, { type: recorder.mimeType || 'video/webm' }); void persist(current, blob).catch(() => {}); };
        recorder.onerror = () => stop();
        recorder.start(800);
        stream.getVideoTracks()[0]?.addEventListener('ended', stop, { once: true });
      }
      current.timer = setInterval(() => { notify({ elapsed: elapsed() }); if (elapsed() >= 180000) stop(); }, 500);
      notify({ phase: 'recording', title: options.title, mode: options.mode, message: '', paused: false });
    } catch (error) {
      stream?.getTracks().forEach(track => track.stop());
      if (session) cleanupCapture(session); session = null;
      notify({ phase: 'idle', message: '录制未开始：' + (error.message || '已取消选择或权限未开启') });
      throw error;
    }
  }
  function pause() {
    if (!session || state.phase !== 'recording') return;
    if (session.pausedAt) { session.pauseDuration += performance.now() - session.pausedAt; session.pausedAt = 0; session.recorder?.resume(); notify({ paused: false }); }
    else { session.pausedAt = performance.now(); session.recorder?.pause(); notify({ paused: true }); }
  }
  window.addEventListener('beforeunload', event => { if (state.phase !== 'idle') { event.preventDefault(); event.returnValue = ''; } });
  return { snapshot: () => state, subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); }, start, stop, pause,
    retry: () => session && persist(session, session.blob),
    discard() { if (session) cleanupCapture(session); session = null; notify({ phase: 'idle', message: '已放弃本次未保存的录制。' }); } };
}

export async function loadVideo(blob, durationHint = 0) {
  const video = document.createElement('video'); video.muted = true; video.preload = 'auto'; video.playsInline = true;
  const url = URL.createObjectURL(blob); video.src = url;
  await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error('视频读取超时')), 15000); video.onloadeddata = () => { clearTimeout(timer); resolve(); }; video.onerror = () => { clearTimeout(timer); reject(new Error('视频无法解码，请使用 WebM 或 MP4 录屏')); }; });
  let duration = Number.isFinite(video.duration) ? video.duration : durationHint;
  if (!duration || duration < .1) {
    video.currentTime = 1e6;
    await new Promise(resolve => { video.onseeked = resolve; setTimeout(resolve, 1800); });
    duration = Number.isFinite(video.duration) ? video.duration : 0;
  }
  if (!duration || duration > 181) { URL.revokeObjectURL(url); throw new Error('请使用3分钟以内且时长可读取的录屏'); }
  return { video, url, duration, dispose() { video.pause(); video.removeAttribute('src'); video.load(); URL.revokeObjectURL(url); } };
}

export async function sampleVideo(blob, durationHint) {
  const loaded = await loadVideo(blob, durationHint);
  try {
    const { video, duration } = loaded;
    const times = [...new Set([0, .2, .4, .6, .8, .98].map(value => Math.round(Math.max(0, duration - .08) * value * 100) / 100))];
    const canvas = document.createElement('canvas'); const ratio = Math.min(1, 1280 / video.videoWidth);
    canvas.width = Math.max(1, Math.round(video.videoWidth * ratio)); canvas.height = Math.max(1, Math.round(video.videoHeight * ratio));
    const frames = [];
    for (const time of times) {
      if (Math.abs(video.currentTime - time) > .02) {
        await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error('无法定位录屏时间点')), 8000); video.onseeked = () => { clearTimeout(timer); resolve(); }; video.currentTime = time; });
      }
      canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
      frames.push({ time, image: canvas.toDataURL('image/jpeg', .68) });
    }
    return frames;
  } finally { loaded.dispose(); }
}
