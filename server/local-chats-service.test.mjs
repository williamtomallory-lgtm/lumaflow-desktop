import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createStore } from './store.mjs';
import { createLocalChatsService } from './local-chats-service.mjs';

const fixture = (generate = async () => ({ text: '合成模型回复', model: 'synthetic' })) => { const store = { state: { localChats: [] }, save() {} }; const service = createLocalChatsService({ store, generate }); const call = (pathname, method = 'GET', body) => service.handle({ pathname, method, body }); return { store, call }; };
test('independent chats and message edits persist across a real store restart without changing WeChat records', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'lumaflow-chats-'));
  try {
    const store = createStore(directory); store.state.requests.push({ id: 'untouched' }); const service = createLocalChatsService({ store, generate: async () => ({ text: '合成回复' }) });
    const first = (await service.handle({ pathname: '/local/chats', method: 'POST' })).chat;
    delete first.scope;
    const scope = new URLSearchParams({ scope: 'reception' });
    const named = (await service.handle({ pathname: '/local/chats', method: 'POST', body: { title: '12 月 1 日接待' }, query: scope })).chat;
    await service.handle({ pathname: '/local/chats/reception-title', method: 'PUT', body: { title: '十二月主对话' } });
    const side = '/local/chats/' + named.id;
    await assert.rejects(service.handle({ pathname: side, method: 'GET' }), error => error.statusCode === 404);
    await service.handle({ pathname: side, method: 'PUT', query: scope, body: { revision: named.revision, title: '12 月 1 日晚间接待' } });
    const added = await service.handle({ pathname: '/local/chats/' + first.id + '/messages', method: 'POST', body: { text: '合成用户问题' } });
    await service.handle({ pathname: '/local/chats/' + first.id + '/generate', method: 'POST', body: { messageId: added.message.id } });
    const reloaded = createStore(directory), chat = reloaded.state.localChats[0]; assert.equal(chat.messages.length, 2); assert.equal(chat.messages[1].replyToText, '合成用户问题'); assert.deepEqual(reloaded.state.requests, [{ id: 'untouched' }]);
    const reopened = createLocalChatsService({ store: reloaded });
    const list = query => reopened.handle({ pathname: '/local/chats', method: 'GET', query });
    assert.deepEqual((await list()).chats.map(row => row.id), [first.id]);
    assert.deepEqual((await list(scope)).chats.map(row => row.title), ['12 月 1 日晚间接待']);
    assert.equal((await reopened.handle({ pathname: '/local/chats/reception-title', method: 'GET' })).title, '十二月主对话');
    await reopened.handle({ pathname: side, method: 'PUT', query: scope, body: { revision: named.revision, scope: 'assistant' } });
    assert.equal((await list(scope)).chats.length, 0);
    assert.equal((await list()).chats.length, 2);
  } finally { assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir())); assert(path.basename(directory).startsWith('lumaflow-chats-')); await rm(directory, { recursive: true, force: true }); }
});
test('repeated generation reuses its saved reply; editing a question marks the original answer and permits a fresh reply', async () => {
  let count = 0; const { call } = fixture(async () => ({ text: '合成回答 ' + ++count })); const chat = (await call('/local/chats', 'POST')).chat, route = '/local/chats/' + chat.id;
  const question = (await call(route + '/messages', 'POST', { text: '原问题' })).message;
  await call(route + '/generate', 'POST', { messageId: question.id }); await call(route + '/generate', 'POST', { messageId: question.id }); assert.equal(count, 1);
  const revised = await call(route + '/messages/' + question.id, 'PUT', { revision: chat.revision, text: '新问题' }); assert.equal(revised.chat.messages[1].stale, true); assert.equal(revised.chat.messages[1].replyToText, '原问题');
  await call(route + '/generate', 'POST', { messageId: question.id }); assert.equal(count, 2); assert.equal(chat.messages.at(-1).replyToText, '新问题');
  await assert.rejects(call(route, 'DELETE', { revision: 1 }), error => error.statusCode === 409);
});
test('failed or cancelled inference retains the user question and never invents an assistant answer', async () => {
  const failed = fixture(async () => { throw new Error('not configured'); }), chat = (await failed.call('/local/chats', 'POST')).chat, route = '/local/chats/' + chat.id;
  const question = (await failed.call(route + '/messages', 'POST', { text: '保留问题' })).message;
  await assert.rejects(failed.call(route + '/generate', 'POST', { messageId: question.id }), /not configured/); assert.equal(chat.messages.length, 1);
  let resolve; const paused = fixture(() => new Promise(done => { resolve = done; })), next = (await paused.call('/local/chats', 'POST')).chat, url = '/local/chats/' + next.id;
  const user = (await paused.call(url + '/messages', 'POST', { text: '停止测试' })).message;
  const generation = paused.call(url + '/generate', 'POST', { messageId: user.id });
  await assert.rejects(paused.call(url + '/messages', 'POST', { text: '不应并发修改' }), error => error.statusCode === 409);
  await paused.call(url + '/cancel', 'POST'); resolve({ text: '不应该保存' }); await assert.rejects(generation, /停止/); assert.equal(next.messages.length, 1);
});

test('reception side chats keep the Beijing creation date and sort by creation, even after edits', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-01T15:59:59Z') });
  const { store } = fixture();
  const service = createLocalChatsService({ store });
  const query = new URLSearchParams({ scope: 'reception' });
  const call = (pathname, method = 'GET', body) => service.handle({ pathname, method, body, query });
  const first = (await call('/local/chats', 'POST')).chat;
  assert.equal(first.title, '2026-12-01');
  t.mock.timers.tick(1_001);
  const latest = (await call('/local/chats', 'POST')).chat;
  assert.equal(latest.title, '2026-12-02');
  await call('/local/chats/' + latest.id + '/messages', 'POST', { text: '首条消息不会覆盖日期' });
  assert.equal(latest.title, '2026-12-02');
  t.mock.timers.tick(1_000);
  await call('/local/chats/' + first.id, 'PUT', { revision: first.revision, title: '手动修改的旧侧聊' });
  assert.equal(first.title, '手动修改的旧侧聊');
  assert.ok(first.updatedAt > latest.updatedAt);
  assert.deepEqual((await call('/local/chats')).chats.map(row => row.id), [latest.id, first.id]);
});
