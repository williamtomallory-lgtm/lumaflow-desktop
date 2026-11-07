// Request observations stay in memory. Only explicitly selected connections receive a request.
const observations = new WeakMap();
function health(config) {
  const key = config.providers || config;
  let value = observations.get(key);
  if (!value) { value = new Map(); observations.set(key, value); }
  return value;
}
export function poolConfiguration(config = {}) {
  const known = new Set((config.providers || []).map(row => row.id));
  return { enabled: config.modelPool?.enabled === true,
    providerIds: [...new Set(config.modelPool?.providerIds || [])].filter(id => known.has(id)) };
}
export function poolStatus(config = {}) {
  const pool = poolConfiguration(config), values = health(config), now = Date.now();
  return { ...pool, members: (config.providers || []).filter(row => pool.providerIds.includes(row.id)).map(row => {
    const current = values.get(row.id) || {};
    return { id: row.id, name: row.name, model: row.model, vision: row.supportsVision !== false,
      available: !(current.cooldownUntil > now), current: row.id === config.selectedProviderId,
      requests: 0, successes: 0, lastLatencyMs: null, lastErrorCode: '', cooldownUntil: null, ...current };
  }) };
}
export function poolCandidates(config, vision = false) {
  const { providerIds } = poolConfiguration(config), values = health(config), now = Date.now();
  return (config.providers || []).filter(row => providerIds.includes(row.id)
    && (!vision || row.supportsVision !== false) && !(values.get(row.id)?.cooldownUntil > now))
    .sort((a, b) => Number(b.id === config.selectedProviderId) - Number(a.id === config.selectedProviderId)
      || (values.get(a.id)?.lastLatencyMs ?? Infinity) - (values.get(b.id)?.lastLatencyMs ?? Infinity)
      || providerIds.indexOf(a.id) - providerIds.indexOf(b.id));
}
export function recordPoolResult(config, id, started, error) {
  const values = health(config), previous = values.get(id) || { requests: 0, successes: 0 };
  values.set(id, { requests: previous.requests + 1, successes: previous.successes + Number(!error),
    lastLatencyMs: Date.now() - started, lastErrorCode: error?.code || '',
    cooldownUntil: error ? Date.now() + (error.code === 'MODEL_RATE_LIMITED' ? 60000 : 15000) : null });
}
