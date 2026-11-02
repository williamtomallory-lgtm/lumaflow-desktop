import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const gateway = 'http://127.0.0.1:31415';
const localService = 'http://127.0.0.1:18745';
async function call(origin, route, token, body, method) {
  const response = await fetch(origin + route, {
    method: method || (body === undefined ? 'GET' : 'POST'),
    headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    redirect: 'error', signal: AbortSignal.timeout(20000),
  });
  const data = await response.json();
  if (!response.ok || data.status === false) throw new Error(`${route}: ${data.msg || data.error?.message || response.status}`);
  return data;
}
const { token: session } = await call(gateway, '/api/auth/desktop-session', null, {});
if (!session) throw new Error('FreeLLMAPI desktop session was not available.');
const providerList = await call(gateway, '/api/keys/providers', session);
const keyless = [];
for (const provider of providerList.providers) {
  if (!provider.keyless || provider.kind !== 'chat') continue;
  const saved = provider.configured ? provider : await call(gateway, '/api/keys', session, { platform: provider.platform, label: '免密免费渠道' });
  keyless.push({ platform: provider.platform, name: provider.name, enabled: saved.enabled ?? saved.enabledKeyCount > 0 });
}
// The user explicitly requested cloud models only. Remove only the former Bonsai endpoint.
const keysResponse = await call(gateway, '/api/keys', session);
const keys = Array.isArray(keysResponse) ? keysResponse : keysResponse.keys || keysResponse.items || [];
for (const key of keys) {
  if (key.platform === 'custom' && (key.label === '本机 Bonsai' || /^http:\/\/127\.0\.0\.1:8081(?:\/|$)/.test(key.baseUrl || ''))) {
    await call(gateway, '/api/keys/' + key.id, session, undefined, 'DELETE');
  }
}
await call(gateway, '/api/fallback/routing', session, { strategy: 'smartest', exploreEnabled: false }, 'PUT');
const { apiKey } = await call(gateway, '/api/settings/api-key', session);
const localToken = (await readFile(path.join(root, 'data/local-token.txt'), 'utf8')).trim();
const settings = (await call(localService, '/local/config', localToken)).data.config;
const previousSelection = settings.selectedProviderId;
const provider = { id: 'freellmapi-gateway', name: '免费云端模型池 · 自动择优', baseUrl: gateway + '/v1', model: 'auto:smart', apiKey, apiStyle: 'chat-completions' };
settings.providers = settings.providers.filter(item => item.id !== provider.id && item.id !== 'local-bonsai' && !/bonsai/i.test(item.model || ''));
settings.providers.push(provider);
settings.selectedProviderId = settings.providers.some(item => item.id === previousSelection) ? previousSelection : provider.id;
await call(localService, '/local/config', localToken, settings, 'PUT');
const catalog = await call(gateway, '/api/fallback', session);
const current = await call(gateway, '/api/keys/providers', session);
const summary = {
  version: '0.16.16', url: gateway, model: 'auto:smart', strategy: 'smartest', localModelsAllowed: false,
  keylessChannels: keyless.map(item => ({ ...item, catalogModels: catalog.filter(row => row.platform === item.platform && row.keyCount > 0).length })),
  catalogModels: catalog.length,
  configuredModelRows: catalog.filter(row => row.enabled && row.keyCount > 0).length,
  configuredVisionRows: catalog.filter(row => row.enabled && row.keyCount > 0 && row.supportsVision).length,
  providersRequiringKeys: current.providers.filter(item => !item.keyless && item.kind === 'chat' && !item.configured).map(({ platform, name }) => ({ platform, name })),
  updatedAt: new Date().toISOString(),
};
await writeFile(path.join(root, 'gateway/provider-status.json'), JSON.stringify(summary, null, 2));
await writeFile(path.join(root, 'gateway/integration.json'), JSON.stringify({ version: summary.version, url: gateway, model: summary.model, strategy: summary.strategy, localProviderId: provider.id, localModelsAllowed: false, updatedAt: summary.updatedAt }, null, 2));
console.log(JSON.stringify({ configured: true, model: provider.model, localModelsAllowed: false, configuredModelRows: summary.configuredModelRows, configuredVisionRows: summary.configuredVisionRows, credentialsPrinted: false }));
