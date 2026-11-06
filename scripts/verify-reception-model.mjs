// Optional live smoke test. Only the synthetic fixture and synthetic opening hours leave this computer.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { handleReply } from '../server/model-adapter.mjs';
const root = path.resolve(import.meta.dirname, '..');
const state = JSON.parse(await fs.readFile(path.join(root, 'data/local-state.json'), 'utf8'));
const selected = state.config.providers.find(item => item.id === state.config.selectedProviderId);
const config = { provider: { ...selected, timeoutMs: 45000 } };
const image = (await fs.readFile(path.join(root, 'verification/synthetic-chat.png'))).toString('base64');
const report = { status: 'FAIL', syntheticDataOnly: true, realWechatMessagesSent: 0 };
try {
  const started = performance.now();
  const result = await handleReply({ config, signal: AbortSignal.timeout(60000), agent: { id: 1, reply_policy: { company_name: '合成商家' } },
    requestBody: { input: [{ role: 'user', content: [{ type: 'input_text', text: '识别当前待承接来信并回复。' }, { type: 'input_image', image_url: 'data:image/png;base64,' + image }] }] },
    retrieveKnowledge: async () => [{ id: 'synthetic-hours', file_name: '合成营业说明.txt', source_locator: '合成营业说明.txt / 第1段', text: '此合成商家营业时间为周一至周五09:00至17:00。仅供自动化验收，不是真实商家资料。' }] });
  assert.equal(result.local_decision.decision, 'reply'); assert.equal(result.local_timing.text_only_composition, true);
  assert.match(result.local_decision.incoming_summary, /营业时间/);
  assert.match(result.local_decision.contents.filter(item => item.type === 'text').map(item => item.text).join(''), /9|09|九/);
  assert.doesNotMatch(result.local_decision.contents.filter(item => item.type === 'text').map(item => item.text).join(''), /预约|节假日|紧急|周末/);
  Object.assign(report, { status: 'PASS', elapsedMs: Math.round(performance.now() - started), timing: result.local_timing, model: result.model, reply: result.local_decision.contents, sources: result.local_retrieval.sources });
} catch (error) { report.error = error.message; report.errorCode = error.code || ''; process.exitCode = 1; }
await fs.writeFile(path.join(root, 'verification/reception-live-model.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
