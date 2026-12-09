import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { planChat } from './chat-intent.mjs';
import { createLocalServer } from './app-server.mjs';

test('chooses tools from the current question without forwarding local requests to research', () => {
  assert.equal(planChat('请查一下今天加拿大最新天气', [], 'chat').mode, 'search');
  assert.equal(planChat('查一下天昭知识库的商品编码', [], 'chat').mode, 'chat');
  assert.equal(planChat('查一下天昭知识库的商品编码', [], 'chat').knowledge, true);
  assert.equal(planChat('不要联网，介绍最新天气预报的计算原理', [], 'chat').mode, 'chat');
  assert.equal(planChat('请搜索附件里的最新价格', [{ extension: 'pdf' }], 'chat').mode, 'chat');
  assert.equal(planChat('请帮我深度调研加拿大近五年照明市场', []).mode, 'research');
  assert.equal(planChat('请对加拿大照明市场进行调研', []).mode, 'research');
  assert.equal(planChat('请综合多个公开来源核对 Node.js 的 LTS 版本', []).mode, 'research');
  assert.equal(planChat('Cross-check the evidence from multiple publications', []).mode, 'research');
  assert.equal(planChat('不用深度调研，快速查一下 Node.js 版本', []).mode, 'search');
  assert.equal(planChat('不要联网，深度调研这个问题', []).mode, 'chat');
  assert.equal(planChat('深度调研这份附件', [{ extension: 'pdf' }]).mode, 'chat');
  assert.equal(planChat('深度调研一下知识库最近新增的目录', []).mode, 'chat');
  assert.equal(planChat('深度调研是什么意思？', []).mode, 'chat');
  assert.equal(planChat('请用 Python 写一个深度调研脚本', []).mode, 'chat');
  assert.equal(planChat('请用示例比较公开来源', [], 'research').mode, 'research');
  assert.equal(planChat('请用 Python 写代码，实现读取价格', [], 'chat').code, true);
  assert.equal(planChat('生成一个 Excel 文件', [], 'chat').output.format, 'xlsx');
});

test('downloads real format artifacts and preserves source bytes during automatic edits', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'lf-doc-flow-'));
  const app = createLocalServer({ dataDirectory: folder, port: 0 });
  try {
    await app.listen();
    const origin = 'http://127.0.0.1:' + app.server.address().port;
    async function call(route, method = 'GET', body) {
      const response = await fetch(origin + route, {
        method, headers: { authorization: 'Bearer ' + app.store.token, 'content-type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const result = await response.json();
      assert.equal(response.ok, true, result.msg);
      return result.data;
    }
    const library = '/local/chats/library', exportRoute = library + '/tools/export';
    const created = async (format, text) => call(exportRoute, 'POST', { format, title: '示例', text });
    const attach = async (file, relativePath = '') => (await call(library, 'POST', { ...file, relativePath })).file;
    const preview = async file => (await call(library + '/' + file.id + '/preview')).text;
    const ask = async (text, ids) => {
      const { chat } = await call('/local/chats', 'POST', {});
      const route = '/local/chats/' + chat.id;
      const { message } = await call(route + '/messages', 'POST', { text, attachmentIds: ids });
      const { chat: updated } = await call(route + '/generate', 'POST', { messageId: message.id });
      return updated.messages.at(-1);
    };

    for (const format of ['docx', 'pptx', 'pdf', 'rtf']) {
      const payload = await created(format, '## 示例标题\n展示原文字。');
      const file = await attach(payload);
      assert.match(await preview(file), /原文字/);
      const copy = await ask('把“原文字”替换成“新内容”', [file.id]);
      assert.match(copy.text, /替换 1 处/);
      assert.match(await preview(copy.artifact), /新内容/);
      const downloaded = await call(library + '/' + file.id + '/download');
      assert.equal(downloaded.base64, payload.base64);
      assert.match(await preview(file), /原文字/);
    }

    const workbook = await attach(await created('xlsx', '地区,金额,状态\n北区,10.25,已完成\n南区,20.75,未完成\n北区,2.25,已完成'));
    const total = await ask('请只统计状态为“已完成”，并按“地区”分组汇总金额', [workbook.id]);
    assert.match(total.text, /12\.50/);
    assert.match(await preview(total.artifact), /核算汇总/);

    const references = await Promise.all(Array.from({ length: 6 }, (_, index) =>
      attach({ name: 'notes.txt', base64: Buffer.from('合成资料').toString('base64') }, '目录/子目录' + index + '/notes.txt')));
    assert.equal(new Set(references.map(file => file.id)).size, 6);
    const { chat } = await call('/local/chats', 'POST', {});
    const { message } = await call('/local/chats/' + chat.id + '/messages', 'POST', {
      text: '请读取目录', attachmentIds: references.map(file => file.id),
    });
    assert.equal(message.attachments.length, 6);
    assert.equal(message.attachments[4].relativePath, '目录/子目录4/notes.txt');
  } finally {
    await new Promise(resolve => app.server.close(resolve));
    await rm(folder, { recursive: true, force: true });
  }
});



test('mixed lookup queries public sources independently and persists both sets of citations', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'lf-mixed-chat-'));
  const app = createLocalServer({ dataDirectory: directory, port: 0 });
  const nativeFetch = globalThis.fetch;
  const publicQueries = [];
  const textModels = [];
  globalThis.fetch = async (input, options) => {
    const url = new URL(String(input));
    if (url.origin === 'https://api.openai.com' && url.pathname === '/v1/responses') {
      const request = JSON.parse(options.body);
      publicQueries.push(request.input);
      return Response.json({ status: 'completed', model: 'gpt-6.2-sol', output: [
        { type: 'web_search_call', status: 'completed' },
        { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Public standards summary.',
          annotations: [{ type: 'url_citation', url: 'https://example.org/public-standard', title: 'Public Standard', end_index: 25 }] }] },
      ] });
    }
    if (url.hostname === 'fixture.invalid' && url.pathname === '/v1/chat/completions') {
      const payload = JSON.parse(options.body);
      textModels.push(payload.model);
      if (payload.model === 'auto:smart') return new Response('temporarily unavailable', { status: 503 });
      const body = { knowledge: '内部测试灯具直径为 43 厘米。[知识库1]',
        comparison: '内档给出了具体灯具尺寸，网页提供公开标准的背景。[知识库1] [网页1]' };
      return Response.json({ model: payload.model, choices: [{ message: { content: JSON.stringify(body) } }] });
    }
    return nativeFetch(input, options);
  };
  try {
    await app.listen();
    const origin = 'http://127.0.0.1:' + app.server.address().port;
    async function call(route, method = 'GET', body, status = 200) {
      const response = await nativeFetch(origin + route, { method, headers: {
        authorization: 'Bearer ' + app.store.token, 'content-type': 'application/json',
      }, ...(body ? { body: JSON.stringify(body) } : {}) });
      const envelope = await response.json();
      assert.equal(response.status, status, envelope.msg);
      return envelope.data;
    }
    const gateway = 'freellmapi-gateway', nemotron = 'our-free-model-test-text';
    const providers = [
      { id: gateway, name: '云端自动择优', baseUrl: 'https://fixture.invalid/v1', model: 'auto:smart', supportsVision: true },
      { id: nemotron, name: 'Our Free Model · Nemotron', baseUrl: 'https://fixture.invalid/v1', model: 'nvidia/nemotron-3.5-super-vl:free',
        supportsVision: false, poolOnly: true },
      { id: 'web', name: '公开检索', baseUrl: 'https://api.openai.com/v1', model: 'gpt-6.2-sol', apiStyle: 'responses' },
    ].map(row => ({ ...row, apiKey: 'synthetic-key' }));
    await call('/local/config', 'PUT', { providers, selectedProviderId: gateway, modelPool: { enabled: true, providerIds: [gateway, nemotron] } });
    const shown = await call('/local/chats/models');
    assert.ok(shown.providers.some(row => row.id === gateway && row.vision));
    assert.ok(shown.providers.every(row => row.id !== nemotron));
    const pool = await call('/local/model-pool/status');
    assert.equal(pool.members.find(row => row.id === nemotron).vision, false);
    await call('/local/providers/inference-test', 'POST', { mode: 'vision', providerId: nemotron }, 400);

    const library = '/local/chats/library';
    const text = 'ZZ-LAMP-A7 内部测试灯具直径为 43 厘米。私密哨兵 PRIVATE-ZZ-CODE';
    const { file } = await call(library, 'POST', { name: '内部灯具.txt', base64: Buffer.from(text).toString('base64') });
    await call(library + '/' + file.id + '/knowledge', 'POST', { agentId: 1 });
    const { chat } = await call('/local/chats', 'POST', {});
    const route = '/local/chats/' + chat.id;
    const question = '先查知识库中的 ZZ-LAMP-A7 灯具直径与 PRIVATE-ZZ-CODE，再联网搜索加拿大公开灯具标准。';
    const { message } = await call(route + '/messages', 'POST', { text: question, providerId: gateway });
    const { chat: complete } = await call(route + '/generate', 'POST', { messageId: message.id, providerId: gateway });
    const reply = complete.messages.at(-1);
    assert.deepEqual(publicQueries, ['联网搜索加拿大公开灯具标准']);
    assert.deepEqual(textModels, ['auto:smart', 'nvidia/nemotron-3.5-super-vl:free']);
    assert.match(reply.text, /## 知识库[\s\S]*43 厘米。\[知识库1\]/u);
    assert.match(reply.text, /## 网页[\s\S]*\[网页1\]\(https:\/\/example\.org\/public-standard\)/u);
    assert.match(reply.text, /## 对照结论/u);
    assert.equal(reply.knowledgeSources[0].title, '内部灯具.txt');
    assert.equal(reply.sources[0].title, 'Public Standard');

    // A mixed question without an independent public topic must not disclose internal references.
    const missing = await call(route + '/messages', 'POST', { text: '查知识库中的 ZZ-LAMP-A7，再联网查这款。', providerId: gateway });
    const partial = await call(route + '/generate', 'POST', { messageId: missing.message.id, providerId: gateway });
    assert.match(partial.chat.messages.at(-1).text, /请补充可以公开搜索的主题/u);
    assert.equal(publicQueries.length, 1);
    const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jkXkAAAAASUVORK5CYII=';
    const { file: image } = await call(library, 'POST', { name: 'synthetic.png', base64: pixel });
    const imageMessage = await call(route + '/messages', 'POST', { text: '看这张测试图', attachmentIds: [image.id], providerId: gateway });
    const callsBeforeImage = textModels.length;
    await call(route + '/generate', 'POST', { messageId: imageMessage.message.id, providerId: gateway }, 503);
    assert.equal(textModels.length, callsBeforeImage, 'No text-only candidate may receive the image request');
  } finally {
    globalThis.fetch = nativeFetch;
    await new Promise(resolve => app.server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
});
