import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const require = createRequire(import.meta.url);
const playwrightCore = require.resolve('playwright-core', { paths: [root, path.resolve(root, '../rea-runtime')] });
const { chromium } = require(playwrightCore);
const html = await fs.readFile(path.join(root, 'server/lumaflow-settings.html'), 'utf8');
const interactions = await fs.readFile(path.join(root, 'server/settings-interactions.js'), 'utf8');
const unified = await fs.readFile(path.join(root, 'client/unified-shell.mjs'), 'utf8');
const interactionSource = await fs.readFile(path.join(root, 'client/interactions.mjs'), 'utf8');
const installer = await fs.readFile(path.join(root, 'scripts/install-unified-shell.mjs'), 'utf8');

function json(res, value) {
  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

function listen(handler) {
  const server = http.createServer(handler);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

assert(installer.includes("frame-src http://127.0.0.1:*"), 'installer must allow an ephemeral loopback frame port');
assert(!unified.includes("'http://127.0.0.1:18745'"), 'model component must not hardcode the frame target origin');
assert(!interactionSource.includes("'http://127.0.0.1:18745'"), 'shortcut/motion bridge must not hardcode the frame target origin');
assert(unified.includes('模型与 API 页面加载超时'), 'model component must expose a timeout fallback');
assert(unified.includes('模型与 API 页面加载失败'), 'model component must expose an iframe error fallback');

const child = await listen((req, res) => {
  const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
  if (pathname === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(html); }
  if (pathname === '/local/settings-interactions.js') { res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' }); return res.end(interactions); }
  if (pathname.endsWith('.css')) { res.writeHead(200, { 'content-type': 'text/css; charset=utf-8' }); return res.end(''); }
  if (pathname === '/local/config') return json(res, { status: true, data: { config: { providers: [{ id: 'test', name: '合成模型', baseUrl: 'https://example.invalid/v1', model: 'test', apiStyle: 'chat-completions', enabled: true, hasApiKey: false }], selectedProviderId: 'test' } } });
  if (pathname === '/local/gateway/status') return json(res, { status: true, data: { connected: false, message: '隔离测试未连接网关', providers: [], models: [], checkedAt: Date.now() } });
  res.writeHead(404); res.end('not found');
});

const parentHtml = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'unsafe-inline'; frame-src http://127.0.0.1:*"><body><iframe title="模型与 API 设置" src="http://127.0.0.1:${child.port}/?embedded=1#token=synthetic"></iframe><script>
const frame=document.querySelector('iframe'); const origin=new URL(frame.src).origin;
window.modelReady=false; window.readyOrigin='';
window.addEventListener('message', event => { if(event.source===frame.contentWindow && event.origin===origin && event.data?.type==='lf:model-settings-ready'){ window.modelReady=true; window.readyOrigin=event.origin; document.body.dataset.ready='true'; } });
frame.addEventListener('load', () => frame.contentWindow.postMessage({type:'lf:model-settings-ping'}, origin));
</script>`;
const parent = await listen((req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; frame-src http://127.0.0.1:*" }); res.end(parentHtml); });

const browser = await chromium.launch({ executablePath: chrome, headless: true, args: ['--disable-gpu'] });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const consoleErrors = [];
  const diagnostics = [];
  page.on('console', message => diagnostics.push(`console:${message.type()}:${message.text()}`));
  page.on('pageerror', error => consoleErrors.push(error.message));
  page.on('requestfailed', request => diagnostics.push(`requestfailed:${request.url()}:${request.failure()?.errorText || ''}`));
  page.on('framenavigated', frame => diagnostics.push(`navigated:${frame.url()}`));
  await page.goto(`http://127.0.0.1:${parent.port}/`, { waitUntil: 'domcontentloaded' });
  await page.locator('iframe').waitFor();
  try { await page.waitForFunction(() => document.body.dataset.ready === 'true', null, { timeout: 5000 }); }
  catch (error) { console.log(JSON.stringify({ status: 'DIAGNOSTIC_FAIL', error: error.message, diagnostics, frames: page.frames().map(frame => frame.url()), childText: await page.frames()[1]?.locator('body').innerText().catch(() => '') })); throw error; }
  assert.equal(await page.evaluate(() => window.readyOrigin), `http://127.0.0.1:${child.port}`);
  assert.equal(await page.frameLocator('iframe').getByRole('tab', { name: '自动选择池', exact: true }).count(), 1);
  assert.deepEqual(consoleErrors, []);
  console.log(JSON.stringify({ status: 'PASS', checks: ['ephemeral-loopback-csp', 'child-ready-handshake', 'ping-recovery', 'settings-content-visible'], consoleErrors }));
} finally {
  await browser.close();
  child.server.closeAllConnections(); parent.server.closeAllConnections();
  await new Promise(resolve => child.server.close(resolve));
  await new Promise(resolve => parent.server.close(resolve));
}
