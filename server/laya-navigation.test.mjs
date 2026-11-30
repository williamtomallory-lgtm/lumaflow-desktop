import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { layaNavigation } from './laya-navigation.mjs';
import { createLocalServer } from './app-server.mjs';
const require = createRequire(import.meta.url);
const { collectLocalNavigation } = require('../client/native-wechat/local-navigation.cjs');
const { selectEligibleUnread } = require('../client/native-wechat/unread-router.cjs');

const rule = { reply_mode: 'all', group_reply_enabled: true, self_names: ['客服甲'] };
const row = (title, extra = {}) => ({ title, source: 'local_ocr', unread: true, title_complete: true,
  preview_text: '你好，请问有现货吗？', rect: { x: 0, y: .2, width: 1, height: .1 }, ...extra });
const observation = rows => ({ observed_at: Date.now(), frame_hash: 'fixture', rows });
function fakeLaya(choice = 'c0') {
  return { calls: [], status: () => ({ ready: true, installed: true }), stop() {},
    async decide(state, questions) { this.calls.push({ state, questions }); return { answers: { next_chat: { choice } }, model: 'fixture', latency_ms: 12 }; } };
}

test('local Laya only sees confirmed private chats and explicitly self-mentioned groups', async () => {
  const laya = fakeLaya('c1');
  const rows = [row('私聊'), row('被提及群', { mentioned_self: true, mention_text: '有人@我' }), row('普通群'),
    row('提及其他人', { mentioned_self: true, mention_text: '@客服乙 来看下' }), row('未知')];
  const known = [{ title: '私聊', type: 'private' }, ...['被提及群', '普通群', '提及其他人'].map(title => ({ title, type: 'group' }))];
  const result = await layaNavigation({ observation: observation(rows), rule, known, laya });
  assert.equal(result.source, 'local_laya'); assert.equal(result.candidates[0].title, '被提及群');
  assert.deepEqual(Object.values(laya.calls[0].state.candidates).map(item => item.title), ['私聊', '被提及群']);
});

test('local routing keeps exact allow/deny scopes, confirmed types and group switch', async () => {
  const laya = fakeLaya();
  const rows = [row('允许'), row('允许的前缀'), row('屏蔽'), row('群', { mentioned_self: true, mention_text: '@客服甲 你好' })];
  const known = rows.map(item => ({ title: item.title, type: item.title === '群' ? 'group' : 'private' }));
  const result = await layaNavigation({ observation: observation(rows), known, laya,
    rule: { ...rule, reply_mode: 'allowlist', allow_titles: ['允许', '屏蔽', '群'], deny_titles: ['屏蔽'], group_reply_enabled: false } });
  assert.deepEqual(result.candidates.map(item => item.title), ['允许']);
  assert.equal(result.source, 'local_ocr');
  assert.equal(laya.calls.length, 0);
});

test('live switching takes the first fully verified unread row without a ranking request', async () => {
  const laya=fakeLaya('c0');
  const rows=[row('较下方',{rect:{x:0,y:.6,width:1,height:.1}}),row('较上方')];
  const known=rows.map(item=>({title:item.title,type:'private'}));
  const result=await layaNavigation({observation:observation(rows),rule,known,laya,preferFirst:true});
  assert.equal(result.source,'local_ocr');
  assert.deepEqual(result.candidates.map(item=>item.title),['较上方']);
  assert.equal(laya.calls.length,0);
});

test('stale, duplicate, incomplete, read and conflicting evidence falls back without inference', async () => {
  const known = [{ title: '冲突', type: 'private' }, { title: '冲突', type: 'group' }, { title: '重复', type: 'private' }, { title: '已读', type: 'private' }];
  const laya = fakeLaya();
  const rows = [row('冲突'), row('重复'), row('重复'), row('已读', { unread: false }), row('未知'), row('截断…')];
  assert.equal(await layaNavigation({ observation: observation(rows), rule, known, laya }), null);
  assert.equal(await layaNavigation({ observation: { ...observation([row('已读')]), observed_at: Date.now() - 10000 }, rule, known, laya }), null);
  assert.equal(laya.calls.length, 0);
});

test('unavailable, truncated, invalid or failed local decisions retain the original path', async () => {
  const args = { observation: observation([row('客户'), row('客户乙', { rect: { x: 0, y: .4, width: 1, height: .1 } })]), rule, known: [{ title: '客户', type: 'private' }, { title: '客户乙', type: 'private' }] };
  assert.equal(await layaNavigation({ ...args, laya: { status: () => ({ ready: false }) } }), null);
  assert.equal(await layaNavigation({ ...args, laya: fakeLaya('invented') }), null);
  assert.equal(await layaNavigation({ ...args, laya: { status: () => ({ ready: true }), decide: async () => { throw Error('offline'); } } }), null);
  assert.equal(await layaNavigation({ ...args, laya: { status: () => ({ ready: true }), decide: async () => ({ usage: { truncated: true } }) } }), null);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(layaNavigation({ ...args, signal: controller.signal, laya: fakeLaya() }), /abort/i);
});

test('OCR row rectangles and full-window badges must have unique overlap', async () => {
  const region = { x: .1, y: .1, width: .3, height: .8 };
  const localRow = row('客户', { rect: { x: 0, y: .25, width: 1, height: .1 } });
  const driver = { recognizeContactRows: async () => [localRow] };
  const unread = { visibleTargets: [{ normalizedX: .15, normalizedY: .34 }] };
  const result = await collectLocalNavigation({}, region, unread, driver);
  assert.equal(result.rows[0].unread, true);
  assert.equal(await collectLocalNavigation({}, region, { visibleTargets: [{ normalizedX: .15, normalizedY: .7 }] }, driver), null);
  driver.recognizeContactRows = async () => [localRow, { ...localRow, title: '重叠' }];
  assert.equal(await collectLocalNavigation({}, region, unread, driver), null);
  driver.recognizeContactRows = async () => [{ ...localRow, duplicate_title: true }];
  assert.equal((await collectLocalNavigation({}, region, unread, driver)).rows[0].title_complete, false);
});

test('a changed sidebar after local inference never switches the native target', async () => {
  let opened = 0, warning = '';
  const frame = { png: Buffer.from('fixture'), image: { width: 8, height: 8, data: Buffer.alloc(256) } };
  const runtime = { agent: { navigationCandidates: async () => ({ source: 'local_laya', frame_hash: 'old', candidates: [{ title: '客户', unread: true, chat_type: 'private' }] }) },
    driver: { openWechatTarget: async () => { opened++; }, capture: async () => ({ ...frame, image: { ...frame.image, data: Buffer.alloc(256, 1) } }) },
    visual: { layout: () => ({ conversationList: { x: 0, y: 0, width: .3, height: 1 } }) }, ensureActive() {}, publish: value => { warning = value.errorMessage; } };
  assert.equal(await selectEligibleUnread(runtime, frame, 1), null);
  assert.equal(opened, 0); assert.match(warning, /列表已变化/);
});

test('authenticated LumaFlow navigation can select one verified unread chat without inference', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'lumaflow-laya-test-'));
  const app = createLocalServer({ dataDirectory: directory, port: 0, layaService: fakeLaya() });
  try {
    app.store.state.config.providers = [];
    app.store.state.receptionChatTypes = [{ title: '客户', type: 'private' }];
    const activeRule = app.store.state.rules.find(item => item.platform === 'wechat');
    Object.assign(activeRule, rule);
    await app.listen();
    const url = 'http://127.0.0.1:' + app.server.address().port;
    assert.equal((await fetch(url + '/local/laya/status')).status, 401);
    const response = await fetch(url + '/client/yijian/reply/responses?platform=wechat', { method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + app.store.token },
      body: JSON.stringify({ local_context: { navigation_only: true, navigation_observation: observation([row('客户')]) } }) });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.local_navigation.source, 'local_ocr');
    assert.equal(result.local_navigation.candidates[0].title, '客户');
    app.store.state.receptionChatTypes.push({ title: '客户乙', type: 'private' });
    const more = [row('客户乙', { rect: { x: 0, y: .1, width: 1, height: .1 } }), row('客户')];
    const navigate = async () => {
      const response = await fetch(url + '/client/yijian/reply/responses?platform=wechat', { method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + app.store.token },
        body: JSON.stringify({ local_context: { navigation_only: true, navigation_observation: observation(more) } }) });
      assert.equal(response.status, 200);
      return (await response.json()).local_navigation;
    };
    app.laya.decide = async () => ({ answers: { next_chat: { choice: 'c1' } }, model: 'fixture', latency_ms: 12 });
    const ranked = await navigate();
    assert.equal(ranked.source, 'local_laya');
    assert.equal(ranked.candidates[0].title, '客户');
    app.laya.decide = async () => { throw new Error('busy'); };
    const fallback = await navigate();
    assert.equal(fallback.source, 'local_ocr');
    assert.equal(fallback.candidates[0].title, '客户乙');
  } finally {
    if (app.server.listening) await new Promise(resolve => app.server.close(resolve));
    assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir()));
    assert(path.basename(directory).startsWith('lumaflow-laya-test-'));
    await fs.rm(directory, { recursive: true, force: true });
  }
});
