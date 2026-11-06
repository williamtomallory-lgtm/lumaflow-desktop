import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createLocalServer } from '../server/app-server.mjs';

const root = path.resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
const { _electron } = require(require.resolve('playwright-core', { paths: [root, path.resolve(root, '../rea-runtime')] }));
const directory = await fs.mkdtemp(path.join(root, 'verification/reception-messages-'));
const profile = path.join(directory, 'profile');
const service = createLocalServer({ dataDirectory: path.join(directory, 'api'), port: 0 });
const createdAt = '2026-11-06T20:00:00Z';
const entries = [
  { id: 'fixture-one', serverRequestId: 'fixture_one', conversation: '小号', incomingMessage: '这款灯有现货吗？', contents: [{ kind: 'text', text: '您好，正在为您核对库存。' }], status: 'sent', createdAt },
  { id: 'fixture-two', serverRequestId: 'fixture_two', conversation: '施工群', incomingMessage: '项目今天正常施工。', contents: [], status: 'skipped', createdAt }
];
service.store.state.requests = entries.map((entry, index) => ({
  id: 'r' + index, model_request_id: entry.serverRequestId, platform: 'wechat', conversation_title: entry.conversation,
  incoming_summary: entry.incomingMessage, draft_text: entry.contents[0]?.text || '', decision: index ? 'no_reply' : 'reply',
  occurred_at: Date.parse(createdAt) / 1000, message_context: { conversation_type: index ? 'group' : 'private', sender_names: [] }
}));
service.store.state.executions = [{ request_id: 'fixture_one', result: 'sent' }];
service.store.save();

let app, page;
const errors = [];
const report = { status: 'FAIL', syntheticOnly: true, realMessagesSent: 0, checks: [] };
const card = id => page.locator(`.exchange-card[data-message-id="${id}"]`);
const menuFor = (id, part) => card(id).locator((part === 'incoming' ? '.incoming-row' : '.outgoing-row') + ' .lf-message-menu');
const openMenu = async (id, part) => { const menu = menuFor(id, part); await menu.locator('summary').click(); await menu.locator('.lf-message-menu-items').waitFor(); return menu; };

try {
  await service.listen();
  const timeline = path.join(profile, 'account-data/account-1/native-runtime/wechat/Timeline');
  await fs.mkdir(timeline, { recursive: true });
  await fs.writeFile(path.join(timeline, 'reply-timeline.json'), JSON.stringify(entries));
  const env = { ...process.env, LUMAFLOW_TEST_PROFILE: profile, LUMAFLOW_TEST_SERVER: 'http://127.0.0.1:' + service.server.address().port, YIJIAN_LOCAL_TOKEN: service.store.token };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: path.join(root, 'app/LumaFlow.exe'), env, timeout: 30000 });
  page = await app.firstWindow();
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => errors.push(error.message));
  await page.getByText('消息与回复', { exact: true }).first().waitFor();
  await page.evaluate(() => window.lumaflow.command({ type: 'refreshHistory' }));
  await page.locator('.incoming-bubble').getByText('这款灯有现货吗？', { exact: true }).waitFor();

  assert.equal(await page.locator('summary[aria-label="来信操作"]').count(), 2);
  assert.equal(await page.locator('summary[aria-label="回复操作"]').count(), 1);
  assert.equal(await page.locator('.lf-message-select input:visible').count(), 0);
  assert.equal(await page.locator('.lf-menu-danger:visible').count(), 0);
  const historicalReply = card('fixture-one').locator('.lf-reply-content');
  await historicalReply.getByText('您好，正在为您核对库存。', { exact: true }).waitFor();
  assert.equal(await card('fixture-one').locator('.lf-reply-content.is-revealing').count(), 0);
  await page.screenshot({ path: path.join(root, 'verification/reception-messages-clean.png') });
  report.checks.push('Default timeline keeps checkboxes and destructive buttons hidden; operation summaries are available on demand and historical reply text is immediate');

  let menu = await openMenu('fixture-one', 'reply');
  assert.deepEqual((await menu.locator('.lf-message-menu-items button').allTextContents()).map(text => text.trim()), ['复制', '选择消息', '删除']);
  await menu.getByRole('button', { name: '删除这条回复', exact: true }).click();
  let dialog = page.getByRole('dialog', { name: '删除这条消息', exact: true });
  await dialog.waitFor();
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(service.store.state.requests[0].draft_text, '您好，正在为您核对库存。');
  report.checks.push('Single reply deletion is reachable through 回复操作 → 删除, and cancelling preserves history');

  menu = await openMenu('fixture-one', 'reply');
  await menu.getByRole('button', { name: '删除这条回复', exact: true }).click();
  dialog = page.getByRole('dialog', { name: '删除这条消息', exact: true });
  await dialog.getByRole('button', { name: '删除消息', exact: true }).click();
  await page.getByText('您好，正在为您核对库存。', { exact: true }).waitFor({ state: 'hidden' });
  assert.equal(service.store.state.requests[0].draft_text, '');
  assert(service.store.state.deletedMessageParts.fixture_one.includes('reply'));
  const nativeAfterReply = JSON.parse(await fs.readFile(path.join(timeline, 'reply-timeline.json'), 'utf8'));
  assert.equal(nativeAfterReply[0].hiddenReply, true);
  const dailyAfterReply = JSON.parse(await fs.readFile(path.join(directory, 'api/message-history/2026-11-06.json'), 'utf8'));
  assert.equal(dailyAfterReply.messages.filter(message => message.direction === 'outgoing').length, 0);
  assert.equal(dailyAfterReply.messages.filter(message => message.direction === 'incoming').length, 2);
  report.checks.push('Single reply deletion removes the reply from the native timeline and daily history while retaining both incoming messages');

  menu = await openMenu('fixture-one', 'incoming');
  await menu.getByRole('button', { name: '选择消息', exact: true }).click();
  let selectionBar = page.getByRole('toolbar', { name: '消息删除操作', exact: true });
  await selectionBar.waitFor();
  let incomingCheckboxes = page.getByRole('checkbox', { name: '选择这条来信', exact: true });
  assert.equal(await incomingCheckboxes.count(), 2);
  assert.equal(await page.getByRole('checkbox', { name: '选择这条回复', exact: true }).count(), 0);
  assert.equal(await incomingCheckboxes.nth(0).isChecked(), true);
  await incomingCheckboxes.nth(1).click();
  await selectionBar.getByText('已选 2 条', { exact: true }).waitFor();
  assert.equal(await selectionBar.getByRole('button', { name: '删除', exact: true }).count(), 1);
  await page.screenshot({ path: path.join(root, 'verification/reception-messages-selection.png') });
  report.checks.push('Global selection starts from a menu item, spans two separate exchanges, and exposes one sticky 消息删除操作 toolbar');

  await selectionBar.getByRole('button', { name: '删除', exact: true }).click();
  dialog = page.getByRole('dialog', { name: '删除选中的消息', exact: true });
  await dialog.waitFor();
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.locator('.incoming-bubble').getByText('这款灯有现货吗？', { exact: true }).waitFor();
  await page.locator('.incoming-bubble').getByText('项目今天正常施工。', { exact: true }).waitFor();
  assert.equal(service.store.state.deletedMessageParts.fixture_one?.includes('incoming') || false, false);
  assert.equal(service.store.state.deletedMessageParts.fixture_two?.includes('incoming') || false, false);
  report.checks.push('Cancelling global deletion preserves both selected exchanges and history');

  await selectionBar.getByRole('button', { name: '退出选择', exact: true }).click();
  await selectionBar.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('.lf-message-select input:visible').count(), 0);

  menu = await openMenu('fixture-one', 'incoming');
  await menu.getByRole('button', { name: '选择消息', exact: true }).click();
  selectionBar = page.getByRole('toolbar', { name: '消息删除操作', exact: true });
  incomingCheckboxes = page.getByRole('checkbox', { name: '选择这条来信', exact: true });
  await incomingCheckboxes.nth(1).click();
  await selectionBar.getByRole('button', { name: '删除', exact: true }).click();
  await page.getByRole('dialog', { name: '删除选中的消息', exact: true }).getByRole('button', { name: '删除消息', exact: true }).click();
  await page.getByText('这款灯有现货吗？', { exact: true }).waitFor({ state: 'hidden' });
  await page.getByText('项目今天正常施工。', { exact: true }).waitFor({ state: 'hidden' });
  assert(service.store.state.deletedMessageParts.fixture_one.includes('incoming'));
  assert(service.store.state.deletedMessageParts.fixture_two.includes('incoming'));
  const nativeAfterIncoming = JSON.parse(await fs.readFile(path.join(timeline, 'reply-timeline.json'), 'utf8'));
  assert.equal(nativeAfterIncoming[0].hiddenIncoming, true);
  assert.equal(nativeAfterIncoming[1].hiddenIncoming, true);
  const dailyAfterIncoming = JSON.parse(await fs.readFile(path.join(directory, 'api/message-history/2026-11-06.json'), 'utf8'));
  assert.equal(dailyAfterIncoming.messages.length, 0);
  assert.equal(await page.locator('.lf-message-select input:visible').count(), 0);
  report.checks.push('Performing global deletion removes both selected incoming messages from native timeline and daily history, then exits selection mode');

  await page.setViewportSize({ width: 980, height: 800 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
  await page.screenshot({ path: path.join(root, 'verification/reception-messages-compact.png') });
  assert.deepEqual(errors, []);
  assert.equal((await page.evaluate(() => window.lumaflow.getState())).isRunning, false);
  report.checks.push('Compact rendering has no page overflow; verification never started WeChat hosting');
  report.status = 'PASS';
} catch (error) {
  report.error = error.message;
  process.exitCode = 1;
  if (page) await page.screenshot({ path: path.join(root, 'verification/reception-messages-failure.png') }).catch(() => {});
} finally {
  if (app) await app.close();
  if (service.server.listening) { service.server.closeAllConnections(); await new Promise(resolve => service.server.close(resolve)); }
  await fs.writeFile(path.join(root, 'verification/reception-messages-report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
}
