import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkInference } from '../server/model-check.mjs';

const root = path.resolve(import.meta.dirname, '..');
const installation = path.join(root, '.local-data', 'our-free-model');
const dataDir = path.join(installation, 'data');
const port = 18900;
const gateway = `http://127.0.0.1:${port}`;
const localService = 'http://127.0.0.1:18745';

async function request(origin, route, { token, method, body, timeoutMs = 12000 } = {}) {
  const response = await fetch(origin + route, {
    method,
    headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body && JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`${route} 返回 HTTP ${response.status}`);
  return response.json();
}

async function start() {
  const entry = path.join(installation, 'source', 'packages', 'standalone', 'service.mjs');
  const { startStandalone } = await import(pathToFileURL(entry).href);
  const service = await startStandalone({ port, dataDir, lanEnabled: false });
  if (service.url !== gateway) {
    await service.close();
    throw new Error(`Our Free Model 需要本机端口 ${port}，该端口目前被占用。`);
  }
  const stop = () => void service.close().catch(() => { process.exitCode = 1; });
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  console.log(`${service.product} ${service.version} · ${gateway}`);
}

async function gatewayConnection() {
  const health = await request(gateway, '/health', { timeoutMs: 2000 });
  if (health.product !== 'standalone' || health.service !== 'our-free-model-standalone') {
    throw new Error('端口 18900 上的服务并非 Our Free Model。');
  }
  const { forwardKey: token } = JSON.parse(await readFile(path.join(dataDir, 'settings.json'), 'utf8'));
  if (typeof token !== 'string' || !token) throw new Error('Our Free Model 本机访问密钥尚未生成。');
  const { data } = await request(gateway, '/v1/models', { token, timeoutMs: 2000 });
  if (!Array.isArray(data)) throw new Error('Our Free Model 未返回模型目录。');
  return { token, models: data };
}

async function add(model, supportsVision) {
  const { token, models } = await gatewayConnection();
  if (!models.some(item => item.id === model)) throw new Error('当前 Our Free Model 目录中没有这个模型。');
  const id = 'our-free-model-' + createHash('sha256').update(model).digest('hex').slice(0, 16);
  const provider = { id, name: 'Our Free Model · ' + model, baseUrl: gateway + '/v1',
    model, apiKey: token, apiStyle: 'chat-completions', supportsVision };
  const checks = [];
  for (const mode of supportsVision ? ['text', 'vision'] : ['text']) {
    const result = await checkInference({ provider, mode });
    if (!result.verified) throw new Error(`模型 ${model} 的${mode === 'vision' ? '视觉' : '文字'}合成测试未通过。`);
    checks.push({ mode, model: result.model, elapsedMs: result.elapsedMs });
  }
  const localToken = (await readFile(path.join(root, 'data', 'local-token.txt'), 'utf8')).trim();
  const localAuth = { token: localToken };
  const { data: { config } } = await request(localService, '/local/config', localAuth);
  const providers = config.providers.some(item => item.id === id)
    ? config.providers.map(item => item.id === id ? provider : item)
    : [...config.providers, provider];
  const providerIds = [...new Set([...config.modelPool.providerIds, id])];
  const body = { ...config, providers, modelPool: { ...config.modelPool, providerIds } };
  const result = await request(localService, '/local/config', { ...localAuth, method: 'PUT', body });
  if (!result.data?.config?.modelPool?.providerIds.includes(id)) throw new Error('连接未保存到 LumaFlow 自动选择池。');
  console.log(JSON.stringify({ id, model, supportsVision, poolEnabled: result.data.config.modelPool.enabled, checks }));
}

try {
  const [action, model, capability, ...extra] = process.argv.slice(2);
  if (action === 'start' && !model) await start();
  else if (action === 'status' && !model) await gatewayConnection();
  else if (action === 'add' && model && (!capability || capability === '--vision') && !extra.length) {
    await add(model, capability === '--vision');
  } else {
    throw new Error('用法：node scripts/our-free-model.mjs start | status | add <模型 ID> [--vision]');
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
