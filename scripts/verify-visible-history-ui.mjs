import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createLocalServer } from '../server/app-server.mjs';
import { ingestVisibleMessages } from '../server/visible-messages.mjs';

const root = path.resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
const { _electron } = require(require.resolve('playwright-core', { paths: [root, path.resolve(root, '../rea-runtime')] }));
const directory = await fs.mkdtemp(path.join(root, 'verification/visible-history-ui-'));
const profile = path.join(directory, 'profile');
const service = createLocalServer({ dataDirectory: path.join(directory, 'data'), port: 0 });
const report = { status: 'FAIL', syntheticDataOnly: true, realWechatMessagesSent: 0, checks: [], screenshots: [] };
const errors = [];
const pass = check => { report.checks.push(check); console.log('PASS: ' + check); };
const sourceRecord = {
  id: 'visible-history-source', platform: 'wechat', conversation_title: '合成可见客户', account_label: '合成客服',
  message_context: { conversation_type: 'private', sender_names: ['合成可见客户'], mentioned_names: [] },
};
const visibleMessages = [
  { sender: '合成可见客户', direction: 'incoming', text: '可见历史来信：请问这个新中式灯具适合客厅吗？', kind: 'text', display_time: '16:20', partial: false },
  { sender: '合成客服', direction: 'outgoing', text: '微信窗口内曾显示的回复，但没有本机发送回执。', kind: 'text', display_time: '16:21', partial: false },
  { sender: '合成可见客户', direction: 'incoming', text: '好', kind: 'text', display_time: '16:22', partial: false },
  { sender: '合成可见客户', direction: 'incoming', text: '好', kind: 'text', display_time: '16:23', partial: false },
];
const legacySummary = '群成员甲：好\n群成员甲：vibe coding不烦躁了，力量训练不无聊了\n群成员甲：和我想的一模一样';
const legacyVariant = '群成员甲：好\n群成员甲：vibe coding不烦躁了，力量训练不无聊了\n@分享卡片 的笔记 110人分享\n群成员甲：和我想的一模一样';
const legacyComplete = '群成员甲：好\n群成员甲：vibe coding不烦躁了，力量训练不无聊了\n@分享卡片 的笔记 110人分享\n小红书\n群成员甲：和我想的一模一样';
const legacyRecord = (id, occurredAt, incoming_summary) => ({
  id, model_request_id: id, platform: 'wechat', account_label: '合成客服', conversation_title: '合成历史群 (3)',
  incoming_summary, retrieval_query: '', draft_text: '', decision: 'no_reply', occurred_at: occurredAt,
  message_context: { conversation_type: 'group', sender_names: ['群成员甲'], mentioned_names: [] },
});
const requestJson = async (base, route, method = 'GET', body) => {
  const response = await fetch(base + route, { method, headers: { authorization: 'Bearer ' + service.store.token, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const payload = await response.json();
  assert.equal(response.ok, true, payload.msg || route + ' failed');
  assert.equal(payload.status, true, payload.msg || route + ' failed');
  return payload.data;
};

let app;
let page;
try {
  // The inbox service is intentionally created before this synthetic seed. The
  // POST cleanup below therefore exercises the same live service instance that
  // the desktop renderer uses, without starting hosting or touching WeChat.
  const firstSync = ingestVisibleMessages(service.store, { sourceRecord, messages: visibleMessages, snapshotId: 'a'.repeat(64), observedAt: 1700000000 });
  assert.equal(firstSync.inserted, 4);
  service.store.state.requests.push(
    legacyRecord('legacy-group-1', 1700000100, legacySummary),
    legacyRecord('legacy-group-2', 1700000160, legacyVariant),
    legacyRecord('legacy-group-3', 1700000220, legacyComplete),
  );
  service.store.save();
  await service.listen();
  const base = 'http://127.0.0.1:' + service.server.address().port;
  const cleanup = await requestJson(base, '/local/inbox/deduplicate', 'POST', {});
  assert.equal(cleanup.removedIncoming, 2);
  const allConversations = await requestJson(base, '/local/inbox?platform=wechat');
  const visibleConversation = allConversations.conversations.find(row => row.title === '合成可见客户');
  const groupConversation = allConversations.conversations.find(row => row.title === '合成历史群 (3)');
  assert.ok(visibleConversation && groupConversation);
  const groupDetail = await requestJson(base, '/local/inbox/' + groupConversation.id);
  assert.equal(groupDetail.conversation.recordCount, 1, '重复群聊应从 3 条可见记录收敛为 1 条');
  const visibleDetail = await requestJson(base, '/local/inbox/' + visibleConversation.id);
  assert.equal(visibleDetail.conversation.recordCount, 4);
  assert.equal(visibleDetail.records.filter(record => record.incoming === '好').length, 2);
  pass('隔离服务中的 legacy no_reply 群聊从 3 条收敛为 1 条，两个不同显示时间的真实“好”确认仍保留');
  report.seed = { visibleInserted: firstSync.inserted, cleanupRemoved: cleanup.removedIncoming, groupRecordCount: groupDetail.conversation.recordCount, visibleRecordCount: visibleDetail.conversation.recordCount };

  const env = { ...process.env, LUMAFLOW_TEST_PROFILE: profile, LUMAFLOW_TEST_SERVER: base, YIJIAN_LOCAL_TOKEN: service.store.token };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: path.join(root, 'app/LumaFlow.exe'), env, timeout: 30000 });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 960));
  await page.locator('.settings-nav').getByRole('button', { name: '聊天整理', exact: true }).click();
  const archive = page.locator('.lf-archive-hosting');
  const list = archive.locator('.lf-inbox-rail');
  await list.locator('.lf-inbox-conversation').filter({ hasText: '合成可见客户' }).waitFor();
  await list.locator('.lf-inbox-conversation').filter({ hasText: '合成可见客户' }).click();
  const history = archive.getByRole('region', { name: '会话历史' });
  await history.getByText('可见历史来信：请问这个新中式灯具适合客厅吗？', { exact: true }).waitFor();
  await history.getByText('微信窗口内曾显示的回复，但没有本机发送回执。', { exact: true }).waitFor();
  assert.equal(await history.locator('.lf-conversation-record').count(), 4);
  assert.equal(await history.locator('.lf-history-incoming').count(), 3);
  assert.equal(await history.locator('.lf-history-reply').count(), 1);
  assert.equal(await history.getByText('好', { exact: true }).count(), 2);
  assert.deepEqual(await history.locator('.lf-conversation-record-meta time').allTextContents(), ['16:20', '16:21', '16:22', '16:23']);
  assert.equal(await history.locator('.lf-history-reply').getByText('微信窗口内的历史消息', { exact: true }).count(), 1);
  assert.equal((await history.innerText()).includes('本机记录为已发送'), false);
  assert.equal((await history.innerText()).includes('已发送'), false);
  const historyBeforeRepeat = await history.locator('.lf-conversation-record').count();
  await page.screenshot({ path: path.join(root, 'verification/visible-history-ui.png') });
  report.screenshots.push('verification/visible-history-ui.png');
  pass('聊天整理显示全部 4 条可见历史消息，保留来信/出信方向、16:20–16:23 原始显示时间和两个不同时间的“好”；未验证出信标注为微信窗口内的历史消息');

  const repeat = ingestVisibleMessages(service.store, { sourceRecord, messages: visibleMessages, snapshotId: 'a'.repeat(64), observedAt: 1700000300 });
  assert.equal(repeat.inserted, 0);
  assert.equal(repeat.reused, 4);
  await page.evaluate(conversationId => window.dispatchEvent(new CustomEvent('lf:inbox-changed', { detail: { conversationId } })), visibleConversation.id);
  await page.waitForTimeout(400);
  assert.equal(await history.locator('.lf-conversation-record').count(), historyBeforeRepeat);
  assert.equal(await history.getByText('好', { exact: true }).count(), 2);
  pass('相同 snapshot 再次导入返回 reused=4，触发 lf:inbox-changed 后当前会话记录数和重复“好”数量稳定');
  report.snapshotRepeat = { inserted: repeat.inserted, reused: repeat.reused, recordCount: historyBeforeRepeat };

  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(980, 800));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.screenshot({ path: path.join(root, 'verification/visible-history-ui-compact.png') });
  report.screenshots.push('verification/visible-history-ui-compact.png');
  const runtime = await page.evaluate(() => window.lumaflow.getState());
  assert.equal(runtime.isRunning, false);
  assert.deepEqual(errors, []);
  pass('980px compact history view has no horizontal overflow, no console errors, and native runtime remains stopped');
  report.consoleErrors = errors;
  report.status = 'PASS';
} catch (error) {
  report.error = error.stack || error.message;
  report.consoleErrors = errors;
  process.exitCode = 1;
  if (page) await page.screenshot({ path: path.join(root, 'verification/visible-history-ui-failure.png') }).catch(() => {});
} finally {
  if (app) await app.close();
  if (service.server.listening) { service.server.closeAllConnections(); await new Promise(resolve => service.server.close(resolve)); }
  await fs.writeFile(path.join(root, 'verification/visible-history-ui-report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
