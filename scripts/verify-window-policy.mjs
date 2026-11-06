import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createLocalServer } from '../server/app-server.mjs';
const root = path.resolve(import.meta.dirname, '..'), require = createRequire(import.meta.url);
const { _electron } = require(require.resolve('playwright-core', { paths: [root, path.resolve(root, '../rea-runtime')] }));
const bridge = path.join(root, 'app/resources/native/win32-local');
process.env.NODE_PATH = path.join(root, 'app/resources/app/node_modules'); require('node:module').Module._initPaths();
const { AgentClient } = require(path.join(bridge, 'agent-client.cjs'));
const { TimelineStore } = require(path.join(bridge, 'timeline-store.cjs'));
const directory = await fs.mkdtemp(path.join(root, 'verification/window-policy-'));
const observation = { decision: 'reply', conversation: '合成客户', query: '你好', message_context: { conversation_type: 'private', sender_names: [], mentioned_names: [] } };
let calls = 0, app, page, api;
const model = http.createServer(async (req, res) => {
  let raw = ''; for await (const part of req) raw += part; const body = JSON.parse(raw); calls++;
  res.setHeader('content-type', 'application/json');
  if (req.url.startsWith('/client/yijian/reply/responses')) {
    assert.equal(body.local_context.observation_only, true);
    return res.end(JSON.stringify({ local_observation: observation }));
  }
  res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(observation) } }] }));
});
const report = { status: 'FAIL', syntheticDataOnly: true, realWechatMessagesSent: 0, checks: [] }, errors = [];
try {
  await new Promise(resolve => model.listen(0, '127.0.0.1', resolve)); const modelURL = 'http://127.0.0.1:' + model.address().port;
  const client = new AgentClient('unused'); client.loadConfiguration = () => ({ endpoint: modelURL + '/client/yijian/reply/responses', model: 'synthetic', apiStyle: 'responses' });
  assert.equal((await client.observe(await fs.readFile(path.join(root, 'verification/synthetic-chat.png')))).query, '你好');
  assert.equal(calls, 1); report.checks.push('Packaged native observation transport reads once without generating a sendable reply');
  api = createLocalServer({ dataDirectory: path.join(directory, 'api') });
  api.store.state.config = { selectedProviderId: 'fixture', providers: [{ id: 'fixture', baseUrl: modelURL + '/v1', model: 'synthetic' }] };
  await new Promise(resolve => api.server.listen(0, '127.0.0.1', resolve));
  const body = JSON.stringify({ local_context: { observation_only: true }, input: [{ role: 'user', content: [{ type: 'input_image', image_url: 'data:image/png;base64,' + (await fs.readFile(path.join(root, 'verification/synthetic-chat.png'))).toString('base64') }] }] });
  const result = await new Promise((resolve, reject) => {
    const req = http.request('http://127.0.0.1:' + api.server.address().port + '/client/yijian/reply/responses?platform=wechat', { method: 'POST', headers: { host: '127.0.0.1:18745', authorization: 'Bearer ' + api.store.token, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } }, res => { let raw = ''; res.on('data', part => raw += part); res.on('end', () => resolve({ code: res.statusCode, value: JSON.parse(raw) })); }); req.on('error', reject); req.end(body);
  });
  assert.equal(result.code, 200); assert.equal(result.value.local_observation.query, '你好'); assert.equal(calls, 2);
  assert.equal(api.store.state.requests.length, 0); assert.equal(api.store.state.executions.length, 0);
  report.checks.push('Authenticated observation endpoint performs one visual request and creates no draft or execution receipt');
  const timeline = new TimelineStore('wechat', path.join(directory, 'native'));
  timeline.save([{ id: 'synthetic-discarded', conversation: '合成客户', incomingMessage: '你好', status: 'discarded', statusReason: '生成时出现新消息，等待重新理解。', statusReasonCode: 'chat_changed', guardMetrics: { difference_ppm: 20000 }, contents: [{ kind: 'text', text: '合成草稿' }], createdAt: new Date().toISOString() }]);
  assert.equal(new TimelineStore('wechat', path.join(directory, 'native')).load()[0].statusReasonCode, 'chat_changed');
  report.checks.push('Discard reason and guard metrics survive native timeline restart');
  const env = { ...process.env, YIJIAN_LOCAL_TOKEN: (await fs.readFile(path.join(root, 'data/local-token.txt'), 'utf8')).trim(), LUMAFLOW_TEST_PROFILE: path.join(directory, 'profile') }; delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: path.join(root, 'app/LumaFlow.exe'), env, timeout: 30000 });
  page = await app.firstWindow(); page.setDefaultTimeout(15000); page.on('pageerror', e => errors.push(e.message));
  await page.getByRole('button', { name: '后台托管', exact: true }).waitFor();
  const actual = await page.evaluate(() => window.lumaflow.getState()); assert.equal(actual.operationMode, 'agent'); assert.equal(actual.isRunning, false);
  assert.equal(await page.getByRole('button', { name: '后台托管', exact: true }).isDisabled(), false);
  await page.getByRole('button', { name: '后台托管', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '后台托管', exact: true });
  await dialog.getByRole('checkbox', { name: '启动托管后自动收起 LumaFlow', exact: true }).check();
  await page.screenshot({ path: path.join(root, 'verification/window-policy-background.png') });
  await dialog.getByRole('button', { name: '保存后台设置', exact: true }).click(); await dialog.waitFor({ state: 'hidden' });
  assert.equal((await page.evaluate(() => window.lumaflow.localBackgroundGet())).backgroundOnStart, true);
  assert.equal((await page.evaluate(() => window.lumaflow.getState())).isRunning, false);
  report.checks.push('Desktop defaults to Agent takeover; background-on-start is configurable before starting without starting the executor');
  const synthetic = { ...actual, timeline: timeline.load() };
  await app.evaluate(({ BrowserWindow }, state) => { const contents = BrowserWindow.getAllWindows()[0].webContents; globalThis.__restoreSend = contents.send.bind(contents); contents.send = (channel, ...args) => channel === 'runtime:state' ? undefined : globalThis.__restoreSend(channel, ...args); globalThis.__restoreSend('runtime:state', state); }, synthetic);
  await page.locator('.outgoing-bubble .lf-draft-reason').getByText('生成时出现新消息，等待重新理解。', { exact: true }).waitFor();
  await page.screenshot({ path: path.join(root, 'verification/window-policy-draft-reason.png') });
  await app.evaluate(({ BrowserWindow }, state) => { const contents = BrowserWindow.getAllWindows()[0].webContents; contents.send = globalThis.__restoreSend; contents.send('runtime:state', state); }, actual);
  report.checks.push('Chat bubble displays the saved discard reason alongside the unsent status');
  assert.deepEqual(errors, []); report.status = 'PASS';
} catch (error) { report.error = error.message; process.exitCode = 1; if (page) await page.screenshot({ path: path.join(root, 'verification/window-policy-failure.png') }).catch(() => {}); }
finally { if (app) await app.close(); model.closeAllConnections(); await new Promise(resolve => model.close(resolve)); if (api) { api.server.closeAllConnections(); await new Promise(resolve => api.server.close(resolve)); } await fs.writeFile(path.join(root, 'verification/window-policy-report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2)); }
