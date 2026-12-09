import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { createLocalServer } from '../server/app-server.mjs';

const root = path.resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
const { _electron } = require(require.resolve('playwright-core', { paths: [root, path.join(root, 'app/resources/app')] }));
const output = path.join(root, 'verification/chat-page');
await mkdir(output, { recursive: true });
const profile = await mkdtemp(path.join(output, 'profile-'));
const appServer = createLocalServer({ dataDirectory: path.join(profile, 'service'), port: 0 });
const requests = [];
const fixture = http.createServer(async (req, res) => {
  const body = [];
  for await (const part of req) body.push(part);
  const payload = JSON.parse(Buffer.concat(body).toString());
  requests.push(payload);
  assert.equal(payload.stream, true);
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  res.flushHeaders();
  const send = delta => res.write('data: ' + JSON.stringify({ model: payload.model, choices: [{ delta }] }) + '\n\n');
  send({ reasoning_content: 'PRIVATE_REASONING' });
  send({ content: '<thi' });
  send({ content: 'nk>PRIVATE_TAGGED_OUTPUT' });
  const first = setTimeout(() => send({ content: '</think>已读到规格文件。\n\n**规格要点**\n\n- 灯罩直径 43 厘米。' }), 1250);
  const second = setTimeout(() => { send({ content: '\n- 建议核对原件。' }); res.end('data: [DONE]\n\n'); }, 3000);
  res.on('close', () => { clearTimeout(first); clearTimeout(second); });
});
await new Promise(resolve => fixture.listen(0, '127.0.0.1', resolve));
await appServer.listen();
const origin = 'http://127.0.0.1:' + appServer.server.address().port;
const modelUrl = 'http://127.0.0.1:' + fixture.address().port + '/v1';
async function call(route, method = 'GET', body) {
  const response = await fetch(origin + route, { method, headers: { authorization: 'Bearer ' + appServer.store.token, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const envelope = await response.json();
  assert.equal(envelope.status, true, envelope.msg);
  return envelope.data;
}
const report = { checks: [], errors: [] };
const check = label => { report.checks.push(label); console.log(label); };
let app, page;
try {
  await call('/local/config', 'PUT', { providers: [
    { id: 'local', name: 'Inkling 2 Mini', model: 'inkling-2-mini', baseUrl: modelUrl, supportsVision: false },
    { id: 'freellmapi-gateway', name: '云端网关', model: 'chat-verification-model', baseUrl: modelUrl, supportsVision: true },
    { id: 'our-free-model-verification', name: 'Our Free Model · Nemotron', model: 'text-only-nemotron', baseUrl: modelUrl,
      supportsVision: false, poolOnly: true },
    { id: 'deepseek-free-verification', name: 'DeepSeek V4.1 Flash 无审查版', model: 'dealignai-deepseek-v4.1-flash-uncensored-fp8:free',
      baseUrl: 'https://api.oneaiapikey.com/v1', supportsVision: false, requiresApiKey: true, freePromotion: true, contextTokens: 1050000 },
  ], selectedProviderId: 'local' });
  const { chat: citedChat } = await call('/local/chats', 'POST', { title: '双来源验收' });
  const time = Date.now();
  const userId = randomUUID();
  const citedRow = appServer.store.state.localChats.find(row => row.id === citedChat.id);
  citedRow.providerId = 'freellmapi-gateway';
  citedRow.messages.push(
    { id: userId, role: 'user', createdAt: time, text: '这条合成记录有两个出处。' },
    { id: randomUUID(), role: 'assistant', createdAt: time, replyTo: userId, mode: 'search',
      text: '## 知识库\n\n尺寸为 43 厘米。[知识库1]\n\n## 网页\n\n标准范围见[网页1](https://example.org/guide)。',
      knowledgeSources: [{ number: 1, title: '示例规格.txt', locator: '示例规格.txt / 片段1' }],
      sources: [{ number: 1, title: '公开标准示例', url: 'https://example.org/guide' }],
    }
  );
  appServer.store.save();
  const env = { ...process.env, YIJIAN_LOCAL_TOKEN: appServer.store.token, LUMAFLOW_TEST_PROFILE: profile, LUMAFLOW_TEST_SERVER: origin };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: path.join(root, 'app/LumaFlow.exe'), env, timeout: 30000 });
  page = await app.firstWindow();
  page.setDefaultTimeout(9000);
  page.on('pageerror', error => report.errors.push(error.message));
  const size = async (w, height) => app.evaluate(({ BrowserWindow }, [width, height]) => {
    const window = BrowserWindow.getAllWindows()[0];
    window.unmaximize();
    window.setMinimumSize(540, 550);
    window.setSize(width, height);
  }, [w, height]);
  await size(1380, 940);
  await page.locator('.settings-nav').getByRole('button', { name: 'Chat', exact: true }).click();
  const chat = page.locator('.lc-app');
  const input = chat.getByLabel('聊天消息');
  await chat.getByRole('heading', { name: '今天想聊点什么？' }).waitFor();
  await chat.getByRole('button', { name: '选择聊天模型' }).click();
  const model = chat.getByRole('menu', { name: '聊天模型' });
  await model.getByRole('group', { name: '本地模型' }).waitFor();
  await model.getByRole('group', { name: '在线 API' }).waitFor();
  assert.equal(await model.getByRole('menuitemradio', { name: /Nemotron/i }).count(), 0);
  assert.doesNotMatch(await model.innerText(), /支持图片|文档及图片文字/u);
  assert.equal(await model.getByRole('menuitemradio', { name: /云端自动择优/ }).locator('small').count(), 0);
  await page.screenshot({ path: path.join(output, 'models-clean.png') });
  const deepSeek = model.getByRole('menuitemradio', { name: /DeepSeek V4.1 Flash/ });
  assert.equal(await deepSeek.isDisabled(), true);
  assert.match(await deepSeek.innerText(), /105 万 token.*需 API Key/u);
  await model.getByRole('menuitemradio', { name: /云端自动择优/ }).click();
  await page.screenshot({ path: path.join(output, 'welcome.png') });
  check('Desktop entry, empty state and cloud-only member hidden from the model picker');
  await chat.getByRole('button', { name: '双来源验收', exact: true }).click();
  const cited = chat.locator('.lc-message.assistant');
  await cited.getByRole('heading', { name: '知识库', exact: true }).waitFor();
  await cited.getByRole('heading', { name: '网页', exact: true }).waitFor();
  await cited.getByText('知识库来源 · 1', { exact: true }).click();
  await cited.getByText('示例规格.txt / 片段1', { exact: true }).waitFor();
  await cited.getByText('网页来源 · 1', { exact: true }).click();
  assert.equal(await cited.getByRole('link', { name: '网页1' }).getAttribute('href'), 'https://example.org/guide');
  await page.screenshot({ path: path.join(output, 'mixed-sources.png') });
  await chat.getByRole('button', { name: '新聊天', exact: true }).click();
  check('Knowledge and web evidence have distinct sections and reference lists');
  assert.equal(await chat.getByRole('radiogroup', { name: '聊天模式' }).count(), 0);
  const plus = chat.getByRole('button', { name: '添加附件' });
  await input.fill('5公里等于多少米？');
  await input.press('Enter');
  await chat.locator('.lc-message.assistant').getByText('5,000 米', { exact: true }).waitFor();
  assert.equal(requests.length, 0);
  await input.fill('今天是星期几？');
  await input.press('Enter');
  await chat.locator('.lc-message.assistant').getByText(/\d{4}-\d{2}-\d{2}，星期/u).waitFor();
  assert.equal(requests.length, 0);
  await chat.getByRole('button', { name: '新聊天', exact: true }).click();
  await input.fill('运行这段 Python\n' + '```python\nimport math\nprint(math.factorial(6))\n```');
  await input.press('Enter');
  await chat.locator('.lc-message.assistant').getByText('代码运行 · Python', { exact: true }).waitFor();
  await chat.locator('.lc-message.assistant').getByText('720', { exact: true }).waitFor();
  await chat.locator('.lc-message.user .lc-code .hljs-keyword').getByText('import', { exact:true }).waitFor();
  assert.equal(await chat.locator('.lc-message.assistant').getByRole('button', { name:'检查与保存' }).count(),0);
  assert.equal(requests.length, 0);
  await input.fill('运行这段 JavaScript\n' + '```javascript\nconsole.log(6 * 7)\n```');
  await input.press('Enter');
  await chat.locator('.lc-message.assistant').getByText('代码运行 · JavaScript', { exact: true }).waitFor();
  await chat.locator('.lc-message.assistant').getByText('42', { exact: true }).waitFor();
  assert.equal(requests.length, 0);
  await chat.getByRole('button', { name: '新聊天', exact: true }).click();
  check('Daily tools and both real code interpreters run from the ordinary composer without calling the model');
  await plus.click();
  const addMenu = chat.getByRole('menu', { name: '添加附件' });
  await addMenu.getByRole('menuitem', { name: /选择文件 / }).waitFor();
  await addMenu.getByRole('menuitem', { name: /选择文件夹/ }).waitFor();
  await page.screenshot({ path: path.join(output, 'add-menu.png') });
  assert.equal(await addMenu.getByRole('menuitem', { name: /搜索|调研/ }).count(), 0);
  await page.keyboard.press('Escape');
  const testFolder = path.join(profile, '附件样例');
  for (let index = 0; index < 6; index++) {
    const directory = path.join(testFolder, '子目录' + index);
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, '同名.txt'), '文件夹合成附件 ' + index);
  }
  await plus.click();
  const chooseFolder = page.waitForEvent('filechooser');
  await addMenu.getByRole('menuitem', { name: /选择文件夹/ }).click();
  await (await chooseFolder).setFiles(testFolder);
  await chat.getByText('附件样例 · 6 个文件').waitFor();
  await chat.getByRole('button', { name: '移除 附件样例' }).click();
  check('Attachments-only plus menu and six nested folder files');

  await chat.getByRole('button', { name: '添加附件' }).click();
  const upload = page.waitForEvent('filechooser');
  await chat.getByRole('menuitem', { name: /^选择文件 / }).click();
  await (await upload).setFiles([{ name: '灯罩规格.txt', mimeType: 'text/plain', buffer: Buffer.from('灯罩直径 43 厘米') }]);
  await chat.getByRole('button', { name: '移除 灯罩规格.txt' }).waitFor();
  await input.fill('这份灯罩规格写了什么？');
  await input.press('Shift+Enter');
  assert.match(await input.inputValue(), /\n$/);
  await input.press('Enter');
  await chat.getByText('正在思考', { exact: true }).waitFor();
  assert.equal(await chat.getByText(/PRIVATE_/).count(), 0);
  const geometry = await chat.evaluate(el => {
    const rect = selector => el.querySelector(selector).getBoundingClientRect();
    return { gap: rect('.lc-stage').bottom - rect('.lc-form').bottom, viewport: rect('.lc-messages').height };
  });
  assert(geometry.gap >= 7 && geometry.gap <= 40 && geometry.viewport > 300, JSON.stringify(geometry));
  await page.screenshot({ path: path.join(output, 'thinking.png') });
  await chat.locator('.lc-live').getByText('规格要点').waitFor();
  assert.equal(await chat.getByText(/PRIVATE_/).count(), 0);
  await chat.getByRole('button', { name: '停止生成' }).click();
  await chat.getByText('已停止生成').waitFor();
  assert.equal(await chat.locator('.lc-message.assistant').count(), 0);
  await chat.getByRole('button', { name: '重试' }).click();
  await chat.locator('.lc-message.assistant').getByText('建议核对原件。', { exact: true }).waitFor();
  await chat.locator('.lc-completion summary').click();
  await chat.locator('.lc-completion').getByText('等待首段回复').waitFor();
  assert.equal(requests.length, 2);
  assert.match(JSON.stringify(requests[1].messages), /灯罩直径 43 厘米/);
  assert.equal(requests[1].model, 'chat-verification-model');
  await page.screenshot({ path: path.join(output, 'reply.png') });
  check('Bottom composer, real streamed answer, hidden reasoning, stop/retry, attachments in model request and persisted elapsed details');

  const answer = chat.locator('.lc-message.assistant');
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true,
    value: { async writeText(text) { window.chatCopiedText = text; } } }));
  await answer.getByRole('button', { name: '复制消息' }).click();
  await page.waitForFunction(() => window.chatCopiedText?.includes('规格要点'));
  await answer.getByRole('button', { name: '有帮助', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.lc-message.assistant [aria-label="有帮助"]')?.getAttribute('aria-pressed') === 'true');
  await answer.getByRole('button', { name: '重新生成' }).click();
  await chat.getByText('正在思考', { exact: true }).waitFor();
  await chat.getByRole('button', { name: '停止生成' }).waitFor({ state: 'hidden' });
  assert.equal(await chat.locator('.lc-message.assistant').count(), 1);
  check('Message copy, local feedback and replace-in-place regeneration');

  const header = chat.locator('.lc-bar');
  const menu = () => chat.getByRole('menu', { name: '对话操作' });
  await header.getByRole('button', { name: /的对话操作/ }).click();
  await menu().getByRole('menuitem', { name: '重命名' }).click();
  const rename = page.getByRole('dialog', { name: '重命名对话' });
  await rename.getByLabel('对话名称').fill('灯具文件审阅');
  await rename.getByRole('button', { name: '保存', exact: true }).click();
  await header.getByText('灯具文件审阅').waitFor();
  await header.getByRole('button', { name: /的对话操作/ }).click();
  await menu().getByRole('menuitem', { name: '置顶', exact: true }).click();
  await chat.getByRole('heading', { name: '置顶' }).waitFor();
  const query = chat.getByRole('searchbox', { name: '搜索对话' });
  await query.fill('建议核对原件');
  await chat.locator('.lc-conversation').getByRole('button', { name: '灯具文件审阅', exact: true }).waitFor();
  await query.fill('');
  await header.getByRole('button', { name: /的对话操作/ }).click();
  await menu().getByRole('menuitem', { name: '归档', exact: true }).click();
  await chat.getByRole('heading', { name: '已归档' }).waitFor();
  await header.getByRole('button', { name: /的对话操作/ }).click();
  await menu().getByRole('menuitem', { name: '取消归档', exact: true }).click();
  await chat.getByRole('heading', { name: '置顶' }).waitFor();
  await input.fill('未发送草稿');
  await chat.locator('.lc-rail').getByRole('button', { name: '新聊天' }).click();
  await chat.locator('.lc-conversation').getByRole('button', { name: '灯具文件审阅', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.lc-form textarea')?.value === '未发送草稿');
  check('Rename, pinned history, body search, archivability and per-conversation draft restore');

  await header.getByRole('button', { name: '文件库', exact: true }).click();
  await chat.getByRole('button', { name: /灯罩规格.txt/ }).click();
  await chat.getByText('灯罩直径 43 厘米', { exact: true }).waitFor();
  await chat.getByRole('button', { name: '加入知识库', exact: true }).click();
  await chat.getByRole('button', { name: '已加入知识库', exact: true }).waitFor();
  await chat.getByRole('button', { name: '用于聊天', exact: true }).click();
  await chat.getByRole('button', { name: '移除 灯罩规格.txt' }).waitFor();
  check('Library preview, explicit knowledge import and reuse as an attachment');

  await size(800, 688);
  await page.waitForFunction(() => document.querySelector('.lc-app').clientWidth < 720);
  const toggle = header.getByRole('button', { name: '聊天侧边栏' });
  await toggle.click();
  await chat.getByRole('searchbox', { name: '搜索对话' }).waitFor();
  await page.screenshot({ path: path.join(output, 'compact-sidebar.png') });
  await page.keyboard.press('Escape');
  await chat.getByRole('searchbox', { name: '搜索对话' }).waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.screenshot({ path: path.join(output, 'compact-chat.png') });
  check('Narrow drawer, Escape, no horizontal overflow and visible composer');
  assert.deepEqual(report.errors, []);
  report.status = 'PASS';
} catch (error) {
  report.status = 'FAIL';
  report.failure = error.stack;
  await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  await app?.close().catch(() => {});
  for (const service of [appServer.server, fixture]) service.closeAllConnections();
  await Promise.all([appServer.server, fixture].map(service => new Promise(resolve => service.close(resolve))));
  await writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}

