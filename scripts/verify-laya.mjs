import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { performance } from 'node:perf_hooks';
import { createLayaService } from '../server/laya-service.mjs';
import { layaNavigation } from '../server/laya-navigation.mjs';
import { createLocalServer } from '../server/app-server.mjs';

const root = path.resolve(import.meta.dirname, '..');
const laya = createLayaService();
const rule = { reply_mode: 'all', group_reply_enabled: true, self_names: ['客服甲'] };
const row = (title, preview_text, extra = {}) => ({ title, preview_text, source: 'local_ocr', unread: true,
  title_complete: true, rect: { x: 0, y: .2, width: 1, height: .1 }, ...extra });
const known = [{ title: '合成客户', type: 'private' }, { title: '合成售后群', type: 'group' }];
const fixture = rows => ({ observed_at: Date.now(), frame_hash: 'synthetic', rows });
const cases = [
  { label: 'private_question', rows: [row('合成客户', '你好，请问这款灯有现货吗？')], expected: '合成客户' },
  { label: 'group_explicit_self_mention', rows: [row('合成售后群', '@客服甲 请核对这批灯具的交期。', { mentioned_self: true, mention_text: '@客服甲 请核对交期' })], expected: '合成售后群' },
  { label: 'group_native_mention_badge', rows: [row('合成售后群', '[有人@我] 什么时候到货？', { mentioned_self: true, mention_text: '[有人@我]' })], expected: '合成售后群' },
  { label: 'group_red_dot_only', rows: [row('合成售后群', '今天的项目进度')], expected: null },
  { label: 'group_mentions_someone_else', rows: [row('合成售后群', '@客服乙 什么时候到货？', { mentioned_self: true, mention_text: '@客服乙 什么时候到货？' })], expected: null },
  { label: 'unknown_type', rows: [row('未知客户', '你好')], expected: null },
];
const report = { synthetic_only: true, real_messages_sent: 0, cloud_requests: 0, tests: [], model_ms: [], navigation_ms: [] };
let app, directory;
try {
  report.runtime = await laya.start();
  for (const item of cases) {
    const result = await layaNavigation({ observation: fixture(item.rows), rule, known, laya });
    assert.equal(result?.candidates?.[0]?.title || null, item.expected, item.label);
    report.tests.push({ case: item.label, passed: true, source: result?.source || 'original_visual_path' });
  }
  // Exercise the same authenticated endpoint used by the packaged bridge, with
  // no cloud provider configured: a local response cannot hide a cloud request.
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'lumaflow-laya-live-test-'));
  app = createLocalServer({ dataDirectory: directory, port: 0, layaService: laya });
  app.store.state.config.providers = [];
  app.store.state.receptionChatTypes = known;
  Object.assign(app.store.state.rules.find(item => item.platform === 'wechat'), rule);
  await app.listen();
  const url = 'http://127.0.0.1:' + app.server.address().port + '/client/yijian/reply/responses?platform=wechat';
  for (let index = 0; index < 24; index++) {
    const item = cases[index % 3], started = performance.now();
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', authorization: 'Bearer ' + app.store.token },
      body: JSON.stringify({ local_context: { navigation_only: true, navigation_observation: fixture(item.rows) } }) });
    assert.equal(response.status, 200);
    const result = (await response.json()).local_navigation;
    assert.equal(result.source, 'local_laya'); assert.equal(result.candidates[0].title, item.expected);
    report.model_ms.push(result.latency_ms); report.navigation_ms.push(performance.now() - started);
  }
  const summary = values => {
    const sorted = [...values].sort((a, b) => a - b);
    return { samples: sorted.length, min: +sorted[0].toFixed(2), median: +sorted[Math.floor(sorted.length / 2)].toFixed(2),
      p95: +sorted[Math.ceil(sorted.length * .95) - 1].toFixed(2), max: +sorted.at(-1).toFixed(2) };
  };
  report.summary = { model_ms: summary(report.model_ms), local_navigation_http_ms: summary(report.navigation_ms),
    includes: 'local HTTP, exact eligibility rules, real GPU inference',
    excludes: 'WeChat screenshot, OCR, keyboard search, window load, title verification, reply generation' };
  await fs.mkdir(path.join(root, 'verification'), { recursive: true });
  await fs.writeFile(path.join(root, 'verification/laya-report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ passed: report.tests.length + report.navigation_ms.length, runtime: report.runtime, summary: report.summary, real_messages_sent: 0 }));
} finally {
  if (app?.server.listening) await new Promise(resolve => app.server.close(resolve));
  laya.stop();
  if (directory) {
    assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir()));
    assert(path.basename(directory).startsWith('lumaflow-laya-live-test-'));
    await fs.rm(directory, { recursive: true, force: true });
  }
}
