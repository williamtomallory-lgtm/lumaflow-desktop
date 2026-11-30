import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createLocalServer } from '../server/app-server.mjs';

const root = path.resolve(import.meta.dirname, '..'), require = createRequire(import.meta.url);
const { chromium } = require(require.resolve('playwright-core', { paths: [root, path.resolve(root, '../rea-runtime')] }));
const directory = await fs.mkdtemp(path.join(root, 'verification/model-pool-ui-'));
const service = createLocalServer({ dataDirectory: path.join(directory, 'data'), port: 0 });
let browser;
const report = { status: 'FAIL', syntheticOnly: true, realModelRequests: 0, messagesSent: 0 };
try {
  await service.listen();
  browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
  const page = await browser.newPage({ viewport: { width: 1120, height: 860 } });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:' + service.server.address().port + '/local/health?embedded=1#token=' + service.store.token);
  await page.getByRole('tab', { name: '自定义 API', exact: true }).click();
  await page.locator('#new').click();
  await page.locator('#name').fill('合成自定义连接');
  await page.locator('#base').fill('https://example.invalid/v1');
  await page.locator('#model').fill('synthetic-text');
  await page.locator('#key').fill('synthetic-ui-secret-123');
  await page.locator('#provider-pool-enabled').check();
  await page.locator('#supports-vision').uncheck();
  await page.locator('#save').click();
  await page.waitForFunction(() => document.querySelector('#key').value === '' && document.querySelector('#status').textContent.includes('连接已保存'));
  const provider = service.store.state.config.providers.find(row => row.name === '合成自定义连接');
  assert(provider); assert.equal(provider.supportsVision, false); assert.equal(provider.apiKey, 'synthetic-ui-secret-123');
  assert(service.store.state.config.modelPool.providerIds.includes(provider.id));
  await page.getByRole('tab', { name: '自动选择池', exact: true }).click();
  await page.locator('#pool-switch').check();
  await page.locator('#save-pool').click();
  await page.waitForFunction(() => document.querySelector('#status').textContent.includes('自动选择池已保存'));
  assert.equal(service.store.state.config.modelPool.enabled, true);
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#pool-switch').checked);
  assert.equal(await page.locator('.model-pool-row').filter({ hasText: '合成自定义连接' }).count(), 1);
  await page.getByLabel('测试连接', { exact: true }).selectOption(provider.id);
  assert(await page.locator('#vision-test').isDisabled());
  let tested;
  await page.route('**/local/providers/inference-test', async route => {
    tested = route.request().postDataJSON();
    await route.fulfill({ json: { status: true, data: { verified: true, model: provider.model, output: 'LUMAFLOW_OK', message: '文字回复测试通过' } } });
  });
  await page.getByRole('button', { name: '文字测试', exact: true }).click();
  await page.locator('#test-result').getByText('文字回复测试通过').waitFor();
  assert.deepEqual(tested, { providerId: provider.id, mode: 'text' });
  assert(!await page.locator('body').innerText().then(text => text.includes('synthetic-ui-secret-123')));
  assert.deepEqual(errors, []);
  Object.assign(report, { status: 'PASS', checks: ['custom API saved through real settings controls', 'key retained without returning to form', 'explicit pool membership persisted', 'text-only capability persisted', 'pool enabled and restored after reload', 'test targets the selected connection and disables unsupported image input'] });
} catch (error) { report.error = error.stack; process.exitCode = 1; }
finally {
  await browser?.close(); service.server.closeAllConnections(); await new Promise(resolve => service.server.close(resolve));
  await fs.writeFile(path.join(root, 'verification/model-pool-ui-report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
}
