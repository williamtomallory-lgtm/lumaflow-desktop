const GATEWAY = 'http://127.0.0.1:31415';

// Deliberately project safe fields. Dashboard sessions and upstream credentials never leave this module.
export function summarizeGateway(providerData, catalog, routing) {
  const candidates = catalog.filter(row => row.enabled && row.keyCount > 0 && !row.retiredUpstream);
  const scores = new Map((routing.scores || []).map(row => [String(row.modelDbId), row]));
  const providers = (providerData.providers || []).filter(row => row.kind === 'chat').map(row => {
    const models = candidates.filter(model => model.platform === row.platform);
    return { platform: row.platform, name: row.name, keyless: Boolean(row.keyless), configured: Boolean(row.configured),
      enabled: Number(row.enabledKeyCount) > 0, models: models.length, visionModels: models.filter(model => model.supportsVision).length };
  }).sort((a, b) => Number(b.enabled) - Number(a.enabled) || Number(b.keyless) - Number(a.keyless) || a.name.localeCompare(b.name));
  const models = candidates.map(row => {
    const score = scores.get(String(row.modelDbId)) || {};
    return { id: String(row.modelDbId), platform: row.platform, name: row.displayName || row.modelId,
      vision: Boolean(row.supportsVision), tools: Boolean(row.supportsTools), score: Number(score.score) || 0,
      rateLimitHits: Number(row.rateLimitHits) || 0, penalty: Number(row.penalty) || 0,
      rpm: Number(row.rpmLimit) || null, rpd: Number(row.rpdLimit) || null,
      requests: Number(score.totalRequests) || 0 };
  }).sort((a, b) => b.score - a.score);
  return { connected: true, checkedAt: new Date().toISOString(), url: GATEWAY, strategy: routing.strategy,
    automatic: routing.strategy === 'smartest', configuredChannels: providers.filter(row => row.enabled).length,
    catalogModels: catalog.length, connectedModels: models.length, visionModels: models.filter(row => row.vision).length,
    quotaRemaining: null, providers, models };
}

export function createGatewayStatus({ fetcher = fetch } = {}) {
  let cache; let pending;
  async function read() {
    const request = async (route, token, body) => {
      const response = await fetcher(GATEWAY + route, { method: body ? 'POST' : 'GET', redirect: 'error',
        signal: AbortSignal.timeout(6000), headers: { ...(token ? { authorization: 'Bearer ' + token } : {}),
          ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      if (!response.ok) throw new Error('Gateway unavailable');
      return response.json();
    };
    try {
      const { token } = await request('/api/auth/desktop-session', null, {});
      if (!token) throw new Error('Gateway session unavailable');
      const results = await Promise.allSettled([request('/api/keys/providers', token), request('/api/fallback', token), request('/api/fallback/routing', token)]);
      if (results.some(result => result.status === 'rejected')) throw new Error('Gateway status unavailable');
      return summarizeGateway(...results.map(result => result.value));
    } catch {
      return { connected: false, checkedAt: new Date().toISOString(), url: GATEWAY,
        message: '免费模型网关暂未连接，请通过 LumaFlow 桌面快捷方式重新启动。', providers: [], models: [] };
    }
  }
  return async () => {
    if (cache && Date.now() - cache.at < 5000) return cache.value;
    if (!pending) pending = read().then(value => { cache = { at: Date.now(), value }; return value; }).finally(() => { pending = null; });
    return pending;
  };
}
