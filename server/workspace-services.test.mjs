import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createTeachingService } from './teaching-service.mjs';
import { createKnowledgeService } from './knowledge-service.mjs';
import { createStore } from './store.mjs';

async function temporary(run) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'lumaflow-workspace-test-'));
  try { await run(directory); }
  finally {
    assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir()));
    assert(path.basename(directory).startsWith('lumaflow-workspace-test-'));
    await fs.rm(directory, { recursive: true, force: true });
  }
}
const query = new URLSearchParams();
const frames = [{ time: 0, image: 'data:image/jpeg;base64,YWJj' }];

test('reviewed teaching is persisted, requires explicit review, and returns to draft after edits', async () => temporary(async directory => {
  const options = { dataDirectory: directory, agentExists: id => id === 1, analyzeFrames: async () => ({}) };
  let service = await createTeachingService(options);
  const created = await service.handle({ pathname: '/local/teaching', method: 'POST', body: { agent_id: 1, title: '合成流程', steps: [{ title: '发送回复', action: '发送给客户', needsConfirmation: false }] } });
  const id = created.data.lesson.id;
  assert.equal(created.data.lesson.steps[0].needsConfirmation, true);
  assert.deepEqual(service.instructions(1), []);
  await assert.rejects(service.handle({ pathname: '/local/teaching/' + id, method: 'PUT', body: { steps: created.data.lesson.steps, status: 'active', reviewed: false } }), /先核对/);
  await service.handle({ pathname: '/local/teaching/' + id, method: 'PUT', body: { steps: created.data.lesson.steps, status: 'active', reviewed: true } });
  service = await createTeachingService(options);
  assert.equal(service.instructions(1)[0].title, '合成流程');
  assert.equal(service.instructions(2).length, 0);
  await service.handle({ pathname: '/local/teaching/' + id, method: 'PUT', body: { steps: created.data.lesson.steps, status: 'draft' } });
  assert.deepEqual(service.instructions(1), []);
}));

test('a failed model analysis preserves the saved video and existing steps', async () => temporary(async directory => {
  const service = await createTeachingService({ dataDirectory: directory, agentExists: () => true, analyzeFrames: async () => { throw new Error('synthetic upstream unavailable'); } });
  const file = new File([Buffer.from('1a45dfa300000000', 'hex')], 'synthetic.webm', { type: 'video/webm' });
  const created = await service.handle({ pathname: '/local/teaching/recordings', method: 'POST', body: { agent_id: 1, title: '仅容器测试，不是可播放视频', file, duration_ms: 1000, steps: [{ title: '保留步骤', action: '查看资料' }] } });
  const lesson = created.data.lesson;
  await assert.rejects(service.handle({ pathname: '/local/teaching/' + lesson.id + '/analyze', method: 'POST', body: { frames, videoSha256: lesson.videoSha256 } }), /synthetic upstream/);
  const after = (await service.handle({ pathname: '/local/teaching/' + lesson.id, method: 'GET' })).data.lesson;
  assert.deepEqual(after.steps, lesson.steps); assert(after.hasVideo); assert.equal(after.analysis, null);
  const bytes = await service.handle({ pathname: '/local/teaching/' + lesson.id + '/video', method: 'GET' }); assert.equal(bytes.bytes.length, 8);
}));

test('analysis attaches provenance, resets approval, and rejects a mismatched recording hash', async () => temporary(async directory => {
  const service = await createTeachingService({ dataDirectory: directory, agentExists: () => true, analyzeFrames: async () => ({ steps: [{ title: '查看产品', action: '打开产品资料', time: 0 }], summary: '合成测试', model: 'synthetic', improvements: [] }) });
  const created = await service.handle({ pathname: '/local/teaching/recordings', method: 'POST', body: { agent_id: 1, title: '合成记录', file: new File([Buffer.from('1a45dfa300000000', 'hex')], 'test.webm') } });
  const lesson = created.data.lesson;
  await assert.rejects(service.handle({ pathname: '/local/teaching/' + lesson.id + '/analyze', method: 'POST', body: { frames, videoSha256: 'wrong' } }), /录屏已发生变化/);
  const result = await service.handle({ pathname: '/local/teaching/' + lesson.id + '/analyze', method: 'POST', body: { frames, videoSha256: lesson.videoSha256 } });
  assert.equal(result.data.lesson.analysis.source, 'cloud_vision_frames'); assert.equal(result.data.lesson.status, 'draft'); assert.equal(result.data.lesson.reviewed, false);
  assert.equal('videoFile' in result.data.lesson, false);
}));

test('knowledge preview paginates full source chunks and reindex preserves customer and source restrictions', async () => temporary(async directory => {
  const store = createStore(directory);
  const storage_name = '00000000-0000-4000-8000-000000000000.txt';
  await fs.writeFile(path.join(directory, 'files', storage_name), '来源原文');
  store.state.knowledge.push({ id: 2, agent_id: 1, file_name: '合成资料.txt', storage_name, sha256: 'synthetic', text: '来源原文', customer_scope: '合成客户', usage_note: '仅原客户', extraction_status: 'ready', chunks: Array.from({ length: 20 }, (_, index) => ({ text: '来源' + index })) });
  const service = createKnowledgeService({ store, extractDocument: async () => ({}) });
  const preview = await service.handle({ pathname: '/local/knowledge/2/preview', method: 'GET', query: new URLSearchParams('page=2') });
  assert.equal(preview.data.chunks.length, 8); assert.equal(preview.data.chunks[0].index, 12); assert.equal('storage_name' in preview.data.document, false);
  await service.handle({ pathname: '/local/knowledge/2/reindex', method: 'POST', query });
  assert.equal(store.state.knowledge[0].customer_scope, '合成客户'); assert.equal(store.state.knowledge[0].usage_note, '仅原客户');
  await service.handle({ pathname: '/local/knowledge/2', method: 'DELETE', query });
  assert.equal(store.state.knowledge.length, 0);
}));
