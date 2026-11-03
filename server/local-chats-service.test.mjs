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
    const added = await service.handle({ pathname: '/local/chats/' + first.id + '/messages', method: 'POST', body: { text: '合成用户问题' } });
    await service.handle({ pathname: '/local/chats/' + first.id + '/generate', method: 'POST', body: { messageId: added.message.id } });
    const reloaded = createStore(directory), chat = reloaded.state.localChats[0]; assert.equal(chat.messages.length, 2); assert.equal(chat.messages[1].replyToText, '合成用户问题'); assert.deepEqual(reloaded.state.requests, [{ id: 'untouched' }]);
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
