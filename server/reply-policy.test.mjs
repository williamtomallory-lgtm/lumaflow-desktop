import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createLocalServer } from './app-server.mjs';
import { replyPolicy, validateReplyPolicy, replyPolicyPrompt, isPaymentReady, applyPaymentReply } from './reply-policy.mjs';

const image = { id: 'receipt-code', agent_id: 1, purpose: 'agent', kind: 'image', name: '收款截图', download_ticket: 'real-ticket' };
const policy = replyPolicy({ company_name: '合成灯具店', payment: { enabled: true, resource_id: image.id, prompt: '这是我们已核对的收款信息。' } });
const agent = { id: 1, reply_policy: policy };

test('eight reception layers use the merchant voice and keep the payment caption and source boundaries', () => {
  const prompt = replyPolicyPrompt(agent, [image]);
  assert.equal((prompt.match(/【第\d层/g) || []).length, 8);
  for (const part of ['合成灯具店', 'LumaFlow', '我们', '原文段落', '当前售价', 'receipt-code', policy.payment.prompt]) assert(prompt.includes(part));
});

test('only explicit present payment requests trigger the configured collection screenshot', () => {
  for (const text of ['我现在准备付款', '怎么付？', '收款码发我一下', '把收款截图给我', '可以支付了', 'I am ready to pay']) assert.equal(isPaymentReady(text), true, text);
  for (const text of ['你好', '我已经付款了', '付款截图发给你了', '已转账，请查收', '我要退款', '先不付款', '暂不付款，先看方案', '我不想支付', '现在不方便付款', '还没准备付款', '明天准备付款', '如果要付款怎么付', '以后付款找谁', '别发收款码', '付款失败了', '等确认后再付款', 'I already paid', 'I am not ready to pay']) assert.equal(isPaymentReady(text), false, text);
});

test('payment images belong to the selected agent and need a live authoritative attachment', () => {
  assert.equal(validateReplyPolicy(policy, [image], 1).payment.resource_id, image.id);
  for (const resources of [[], [{ ...image, agent_id: 2 }], [{ ...image, kind: 'file' }], [{ ...image, disabled: true }], [{ ...image, purpose: 'task' }]]) assert.throws(() => validateReplyPolicy(policy, resources, 1));
  assert.throws(() => validateReplyPolicy({ ...policy, payment: { ...policy.payment, enabled: 'yes' } }, [image], 1));
  for (const value of [null, [], 'invalid', { payment: null }]) assert.throws(() => validateReplyPolicy(value, [image], 1), { code: 'INVALID_REPLY_POLICY' });
});

test('the server gates payment attachments independently of model intent', () => {
  const base = { decision: 'reply', conversation: '合成客户', incoming_summary: '现在准备付款', contents: [{ type: 'text', text: '模型文字' }] };
  assert.deepEqual(applyPaymentReply(base, agent, [image]).contents, [{ type: 'text', text: policy.payment.prompt }, { type: 'image', resource_id: image.id }]);
  const paid = { ...base, incoming_summary: '我已经付款了', contents: [{ type: 'text', text: '我们核实一下到账。' }, { type: 'image', resource_id: image.id }] };
  assert.equal(applyPaymentReply(paid, agent, [image]).contents.length, 1);
  assert.deepEqual(applyPaymentReply(base, { id: 1 }, [image]).contents, base.contents);
  assert.deepEqual(applyPaymentReply(base, agent, []).contents, base.contents);
});

test('policy API authenticates, persists per agent, rejects missing payment images and survives reload', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'lf-policy-'));
  const app = createLocalServer({ dataDirectory: directory });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + app.server.address().port;
  const call = (method, body, authorized = true) => new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : undefined;
    const req = http.request(base + '/local/reply-policy?agent_id=1', { method, headers: { host: '127.0.0.1:18745', ...(authorized ? { authorization: 'Bearer ' + app.store.token } : {}), 'content-type': 'application/json', ...(data ? { 'content-length': Buffer.byteLength(data) } : {}) } }, response => {
      let raw = ''; response.on('data', chunk => raw += chunk); response.on('end', () => resolve({ status: response.statusCode, data: JSON.parse(raw) }));
    }); req.on('error', reject); req.end(data);
  });
  try {
    assert.equal((await call('GET', undefined, false)).status, 401);
    assert.equal((await call('PUT', policy)).status, 400);
    app.store.state.resources.push(image);
    assert.equal((await call('PUT', policy)).status, 200);
    assert.equal((await call('GET')).data.data.policy.company_name, '合成灯具店');
    const reloaded = createLocalServer({ dataDirectory: directory });
    try {
      assert.equal(reloaded.store.state.agents[0].reply_policy.payment.resource_id, image.id);
    } finally {
      await new Promise(resolve => reloaded.server.close(resolve));
    }
    assert.equal(app.store.state.requests.length, 0); assert.equal(app.store.state.executions.length, 0);
  } finally { app.server.closeAllConnections(); await new Promise(resolve => app.server.close(resolve)); assert.equal(path.dirname(path.resolve(directory)), path.resolve(tmpdir())); assert(path.basename(directory).startsWith('lf-policy-')); await rm(directory, { recursive: true, force: true }); }
});
