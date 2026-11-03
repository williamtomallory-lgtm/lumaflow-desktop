import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const root = path.resolve(import.meta.dirname, '..'), require = createRequire(import.meta.url);
const { _electron } = require(require.resolve('playwright-core', { paths: [root, path.resolve(root, '../rea-runtime')] }));
const env = { ...process.env, YIJIAN_LOCAL_TOKEN: (await fs.readFile(path.join(root, 'data/local-token.txt'), 'utf8')).trim(), LUMAFLOW_TEST_PROFILE: path.join(root, 'verification/side-chats-profile') }; delete env.ELECTRON_RUN_AS_NODE;
const report = { status: 'FAIL', checks: [], messagesSent: false, syntheticOnly: true }, errors = [];
let app, page;
try {
  app = await _electron.launch({ executablePath: path.join(root, 'app/LumaFlow.exe'), env, timeout: 30000 }); page = await app.firstWindow(); page.setDefaultTimeout(15000); page.on('pageerror', error => errors.push(error.message));
  await page.locator('.settings-nav').waitFor(); await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 1000));
  assert.equal((await page.evaluate(() => window.lumaflow.getState())).isRunning, false);
  await app.evaluate(({ ipcMain }, file) => {
    const { createLocalChatsService } = process.getBuiltinModule('module').createRequire(file)(file);
    const store = { state: { localChats: [] }, save() {} }; globalThis.__sideChatStore = store;
    const service = createLocalChatsService({ store, generate: async messages => ({ text: '合成回复：' + messages.at(-1).text, model: 'synthetic' }) });
    const previous = ipcMain._invokeHandlers.get('local:workspace-request'); ipcMain.removeHandler('local:workspace-request');
    ipcMain.handle('local:workspace-request', async (event, payload) => { if (!payload.route.startsWith('/local/chats')) return previous(event, payload); try { return { status: true, data: await service.handle({ pathname: payload.route, method: payload.method || 'GET', body: payload.body }) }; } catch (error) { return { status: false, msg: error.message }; } });
  }, path.join(root, 'server/local-chats-service.mjs'));
  await page.reload(); await page.locator('.lf-sidechat-sidebar').waitFor();
  const main = page.locator('.lf-runtime-page'); assert.equal(await main.locator('.lf-inbox-rail').count(), 0); assert.equal(await page.getByRole('button', { name: '会话分类', exact: true }).count(), 0); await main.locator('.lf-chat-welcome').waitFor();
  await page.screenshot({ path: path.join(root, 'verification/side-chats-home.png') }); report.checks.push('Simple main home has ordinary conversation history and no customer/group classification controls');
  await page.getByRole('button', { name: '新建本地对话', exact: true }).click(); const create = page.getByRole('dialog', { name: '新建本地对话', exact: true }); await create.getByLabel('对话名称').fill('合成其他对话'); await create.getByRole('button', { name: '创建对话', exact: true }).click(); await create.waitFor({ state: 'hidden' });
  const local = page.getByRole('region', { name: '本地对话', exact: true }); await local.getByRole('heading', { name: '合成其他对话', exact: true }).waitFor();
  await local.getByLabel('本地对话消息').fill('合成用户问题'); await local.getByLabel('本地对话消息').evaluate(element => { for (let index = 0; index < 2; index++) element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true })); }); await local.getByText('合成回复：合成用户问题', { exact: true }).waitFor();
  assert.equal(await app.evaluate(() => globalThis.__sideChatStore.state.localChats[0].messages.length), 2);
  await local.getByRole('button', { name: '重命名', exact: true }).click(); const rename = page.getByRole('dialog', { name: '重命名对话', exact: true }); await rename.getByLabel('对话名称').fill('合成已改名对话'); await rename.getByRole('button', { name: '保存', exact: true }).click(); await rename.waitFor({ state: 'hidden' });
  await local.locator('.lf-local-message.user').getByRole('button', { name: '编辑消息', exact: true }).click(); const edit = page.getByRole('dialog', { name: '编辑本地消息', exact: true }); await edit.getByLabel('消息内容').fill('本地修改后的问题'); await edit.getByRole('button', { name: '保存', exact: true }).click(); await edit.waitFor({ state: 'hidden' });
  await local.getByText('本地修改后的问题', { exact: true }).waitFor(); assert.match(await local.innerText(), /原问题已编辑/); assert.match(await local.innerText(), /合成用户问题/);
  await local.getByLabel('本地对话消息').fill('尚未发送的草稿'); await page.locator('.lf-sidechat-sidebar').getByRole('button', { name: '主对话', exact: true }).click(); await main.locator('.lf-chat-welcome').waitFor();
  await page.locator('.lf-sidechat-item').filter({ hasText: '合成已改名对话' }).click(); assert.equal(await local.getByLabel('本地对话消息').inputValue(), '尚未发送的草稿');
  await page.screenshot({ path: path.join(root, 'verification/side-chats-editor.png') }); report.checks.push('Create, real service generation contract, rename, local editing, original reply reference and per-chat draft retention');
  await local.locator('.lf-local-message.assistant').getByRole('button', { name: '删除消息', exact: true }).click(); const deletion = page.getByRole('dialog', { name: '删除这条本地消息', exact: true }); await deletion.getByRole('button', { name: '取消', exact: true }).click(); await deletion.waitFor({ state: 'hidden' }); assert.equal(await local.locator('.lf-local-message').count(), 2);
  await local.locator('.lf-local-message.assistant').getByRole('button', { name: '删除消息', exact: true }).click(); await deletion.getByRole('button', { name: '删除消息', exact: true }).click(); await deletion.waitFor({ state: 'hidden' }); await local.locator('.lf-local-message.assistant').waitFor({ state: 'hidden' });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1080, 800)); await page.getByRole('button', { name: '对话记录', exact: true }).click(); const picker = page.getByRole('dialog', { name: '对话记录', exact: true }); await picker.waitFor(); await picker.getByRole('button', { name: '主对话', exact: true }).click(); await picker.waitFor({ state: 'hidden' }); await main.locator('.lf-chat-welcome').waitFor();
  report.checks.push('Delete cancellation and deletion, compact history drawer and return to the main chat');
  const actual = await page.evaluate(() => window.lumaflow.getState());
  await app.evaluate(({ BrowserWindow }, state) => { const contents = BrowserWindow.getAllWindows()[0].webContents; const send = contents.send.bind(contents); contents.send = (channel, ...args) => channel === 'runtime:state' ? undefined : send(channel, ...args); send('runtime:state', state); }, { ...actual, isRunning: true, operationMode: 'assisted', pendingReplyAvailable: true, currentConversation: '合成客户', composerContents: [{ kind: 'text', text: '合成草稿' }], timeline: [{ id: 'reply-link-test', conversation: '合成客户', createdAt: new Date().toISOString(), incomingMessage: '合成对应来信', incomingMessages: [{ id: 'incoming-link-test', text: '合成对应来信', time: '10:00' }], contents: [{ kind: 'text', text: '合成对应回复' }], status: 'awaitingConfirmation' }] });
  const reference = main.getByRole('button', { name: /回复 合成客户 的来信/ }); await reference.waitFor(); assert.match(await reference.innerText(), /合成对应来信/); await reference.click(); await page.screenshot({ path: path.join(root, 'verification/side-chats-main-reply.png') });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false); assert.equal((await page.evaluate(() => window.lumaflow.getState())).isRunning, false); assert.deepEqual(errors, []);
  report.checks.push('Main chat replies quote and locate their actual incoming message; native executor remains stopped'); report.status = 'PASS';
} catch (error) { report.error = error.stack; report.consoleErrors = errors; process.exitCode = 1; await page?.screenshot({ path: path.join(root, 'verification/side-chats-failure.png') }).catch(() => {}); }
finally { await fs.writeFile(path.join(root, 'verification/side-chats.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report)); if (app) await app.close(); }
