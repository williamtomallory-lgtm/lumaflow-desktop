import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';

const MAX_VIDEO = 25 * 1024 * 1024;
const fail = (message, statusCode = 400, code = 'TEACHING_REQUEST_FAILED') => Object.assign(new Error(message), { statusCode, code });
const text = (value, maximum = 2000) => String(value ?? '').replace(/\u0000/g, '').trim().slice(0, maximum);
const risky = /发送|删除|付款|支付|下单|提交|发布|转账|send|delete|payment|publish|transfer/i;
export function normalizeSteps(input) {
  if (!Array.isArray(input) || input.length > 240) throw fail('操作步骤需为列表，最多240步');
  return input.map((step, index) => {
    const title = text(step.title || step.label, 180), action = text(step.action, 1000);
    if (!title && !action) throw fail(`第${index + 1}步需要填写操作说明`);
    return { id: text(step.id, 80) || randomUUID(), title: title || action.slice(0, 120), action,
      time: Math.max(0, Math.min(180, Number(step.time) || 0)), expected: text(step.expected, 1000),
      needsConfirmation: risky.test(title + action) || step.needsConfirmation === true };
  });
}

export async function createTeachingService({ dataDirectory, agentExists, analyzeFrames }) {
  const directory = path.join(dataDirectory, 'teaching');
  const indexPath = path.join(directory, 'index.json');
  await fs.mkdir(directory, { recursive: true });
  let lessons = await fs.readFile(indexPath, 'utf8').then(JSON.parse).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
  let writes = Promise.resolve();
  const save = () => {
    const snapshot = JSON.stringify(lessons, null, 2);
    writes = writes.catch(() => {}).then(async () => { const temporary = indexPath + '.' + randomUUID() + '.tmp'; await fs.writeFile(temporary, snapshot); await fs.rename(temporary, indexPath); });
    return writes;
  };
  const analyzing = new Set();
  const publicLesson = ({ videoFile, revisions, ...lesson }) => ({ ...lesson, hasVideo: Boolean(videoFile), revisionCount: revisions?.length || 0 });
  const byId = id => { const lesson = lessons.find(item => item.id === id); if (!lesson) throw fail('示教记录不存在', 404); return lesson; };
  const videoPath = lesson => {
    if (!new RegExp('^' + lesson.id + '\\.(webm|mp4)$').test(lesson.videoFile || '')) throw fail('此记录没有有效的录屏原件', 404);
    return path.join(directory, lesson.videoFile);
  };
  const revision = lesson => ({ title: lesson.title, goal: lesson.goal, steps: lesson.steps, analysis: lesson.analysis, status: lesson.status, savedAt: new Date().toISOString() });
  const service = {
    instructions(agentId) {
      return lessons.filter(item => item.agentId === agentId && item.status === 'active' && item.reviewed).slice(0, 4).map(item => ({
        title: item.title, goal: item.goal, mode: 'reviewed_reference_only',
        steps: item.steps.slice(0, 16).map(({ title, action, needsConfirmation }) => ({ title, action, needsConfirmation })),
      }));
    },
    async handle({ pathname, method, query, body = {}, signal }) {
      if (pathname === '/local/teaching' && method === 'GET') {
        const agentId = Number(query.get('agent_id'));
        return { data: { lessons: lessons.filter(item => !agentId || item.agentId === agentId).map(publicLesson).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) } };
      }
      if ((pathname === '/local/teaching' || pathname === '/local/teaching/recordings') && method === 'POST') {
        const agentId = Number(body.agent_id || body.agentId);
        if (!agentExists(agentId)) throw fail('请选择有效的 Agent');
        const title = text(body.title, 180);
        if (!title) throw fail('请填写示教名称');
        const durationMs = Number(body.duration_ms || 0);
        if (!Number.isFinite(durationMs) || durationMs < 0 || durationMs > 181000) throw fail('录屏最长3分钟');
        const lesson = { id: randomUUID(), agentId, title, goal: text(body.goal, 2000), status: 'draft', reviewed: false,
          steps: normalizeSteps(typeof body.steps === 'string' ? JSON.parse(body.steps) : body.steps || []),
          durationMs, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), revisions: [], analysis: null };
        if (pathname.endsWith('/recordings')) {
          const file = body.file;
          if (!file || typeof file.arrayBuffer !== 'function' || !file.size || file.size > MAX_VIDEO) throw fail('请选择25MB以内的 WebM 或 MP4 录屏');
          const bytes = Buffer.from(await file.arrayBuffer());
          const webm = bytes.subarray(0, 4).toString('hex') === '1a45dfa3';
          const mp4 = bytes.subarray(4, 8).toString() === 'ftyp';
          if (!webm && !mp4) throw fail('录屏文件不是有效的 WebM 或 MP4 容器');
          lesson.videoFile = lesson.id + (webm ? '.webm' : '.mp4'); lesson.mimeType = webm ? 'video/webm' : 'video/mp4';
          lesson.videoBytes = bytes.length; lesson.videoSha256 = createHash('sha256').update(bytes).digest('hex');
          await fs.writeFile(path.join(directory, lesson.videoFile), bytes, { flag: 'wx' });
        }
        lessons.push(lesson); await save();
        return { data: { lesson: publicLesson(lesson) }, message: '示教已保存为草稿' };
      }
      const match = pathname.match(/^\/local\/teaching\/([a-f0-9-]{36})(?:\/(video|export|analyze))?$/i);
      if (!match) throw fail('示教接口不存在', 404);
      const lesson = byId(match[1]), operation = match[2];
      if (method === 'GET' && operation === 'video') {
        if (!lesson.videoFile || !new RegExp('^' + lesson.id + '\\.(webm|mp4)$').test(lesson.videoFile)) throw fail('此记录没有可用录屏', 404);
        return { bytes: await fs.readFile(videoPath(lesson)), contentType: lesson.mimeType, fileName: lesson.title + path.extname(lesson.videoFile) };
      }
      if (method === 'GET' && operation === 'export') return { bytes: Buffer.from(JSON.stringify({ format: 'lumaflow-operation-teaching-v1', lesson: publicLesson(lesson), execution: 'manual_reference_only' }, null, 2)), contentType: 'application/json', fileName: lesson.title + '.json' };
      if (method === 'GET' && !operation) return { data: { lesson: publicLesson(lesson) } };
      if (method === 'PUT' && !operation) {
        const steps = normalizeSteps(body.steps || []);
        const active = body.status === 'active';
        if (active && (!body.reviewed || !steps.length)) throw fail('请先核对并勾选确认，且至少保存一个步骤');
        lesson.revisions = [...(lesson.revisions || []), revision(lesson)].slice(-8);
        Object.assign(lesson, { title: text(body.title, 180) || lesson.title, goal: text(body.goal, 2000), steps,
          reviewed: active, status: active ? 'active' : 'draft', updatedAt: new Date().toISOString() });
        await save(); return { data: { lesson: publicLesson(lesson) }, message: active ? '已启用为此 Agent 的步骤参考' : '步骤已保存为待核对草稿' };
      }
      if (method === 'POST' && operation === 'analyze') {
        if (!lesson.videoFile) throw fail('先保存或导入一段真实录屏再分析');
        if (analyzing.size) throw fail('已有录屏正在分析，请等待完成', 409);
        const frames = body.frames;
        if (!Array.isArray(frames) || frames.length < 1 || frames.length > 8 || frames.some(frame => !Number.isFinite(frame.time) || frame.time < 0 || frame.time > 181 || !/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(frame.image || '') || frame.image.length > 900000)) throw fail('分析需要1至8张有效的录屏抽帧');
        if (body.videoSha256 !== lesson.videoSha256) throw fail('录屏已发生变化，请重新打开此记录再分析');
        analyzing.add(lesson.id);
        try {
          const result = await analyzeFrames({ title: lesson.title, goal: lesson.goal, frames, events: lesson.steps, signal });
          const steps = normalizeSteps(result.steps);
          if (!steps.length) throw fail('模型没有识别出可核对步骤，请换一段更清晰的录屏', 502);
          lesson.revisions = [...(lesson.revisions || []), revision(lesson)].slice(-8);
          Object.assign(lesson, { steps, status: 'draft', reviewed: false, analysis: { summary: text(result.summary, 3000),
            improvements: (result.improvements || []).map(value => text(value, 500)).slice(0, 12), model: result.model,
            frames: frames.map(frame => frame.time), source: 'cloud_vision_frames', at: new Date().toISOString() }, updatedAt: new Date().toISOString() });
          await save(); return { data: { lesson: publicLesson(lesson) }, message: '录屏分析完成，请核对步骤后再启用' };
        } finally { analyzing.delete(lesson.id); }
      }
      if (method === 'DELETE' && !operation) {
        if (analyzing.has(lesson.id)) throw fail('请等待此录屏分析结束', 409);
        if (lesson.videoFile) await fs.unlink(videoPath(lesson)).catch(error => { if (error.code !== 'ENOENT') throw error; });
        lessons = lessons.filter(item => item.id !== lesson.id); await save();
        return { data: { removed: lesson.id }, message: '示教记录已移除' };
      }
      throw fail('不支持此示教操作', 405);
    },
  };
  return service;
}
