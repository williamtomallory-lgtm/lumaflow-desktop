import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createKnowledgeSearch } from './knowledge-index.mjs';
import { migrateReceptionDefaults } from './reception-defaults.mjs';
import { createDailyMessageHistory } from './message-history.mjs';

export const platforms = ['wechat', 'wecom', 'qq', 'whatsapp'];
export const now = () => Math.floor(Date.now() / 1000);
export const rootDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const defaultStyle = {
  role_description: '本地业务助理', service_goal: '依据已提供的知识和当前对话协助沟通。',
  tone: '自然、专业、礼貌', reply_length: '简短', uses_emoji: false,
  adaptive_message_count_enabled: true, forbidden_commitments: '不能编造事实或做权限之外的承诺',
  handoff_conditions: '事实不明确或涉及付款、承诺时交给人工', learning_enabled: false,
};
export function normalizeStyle(value = {}) {
  const style = { ...defaultStyle };
  for (const key of Object.keys(defaultStyle)) {
    if (typeof defaultStyle[key] === 'boolean') style[key] = value?.[key] === undefined ? defaultStyle[key] : value[key] === true;
    else style[key] = typeof value?.[key] === 'string' ? value[key] : defaultStyle[key];
  }
  return style;
}

export function createStore(directory = path.join(rootDirectory, 'data')) {
  const dataDirectory = path.resolve(directory);
  mkdirSync(dataDirectory, { recursive: true });
  mkdirSync(path.join(dataDirectory, 'files'), { recursive: true });
  const statePath = path.join(dataDirectory, 'local-state.json');
  const tokenPath = path.join(dataDirectory, 'local-token.txt');
  if (!existsSync(tokenPath)) writeFileSync(tokenPath, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' });
  const token = readFileSync(tokenPath, 'utf8').trim();
  if (token.length < 32) throw new Error('本地访问令牌无效：local-token.txt 至少需要32个字符');
  let state;
  let interruptedTasksRecovered = false;
  if (existsSync(statePath)) {
    state = JSON.parse(readFileSync(statePath, 'utf8'));
    if (state.version !== 1) throw new Error('本地数据格式不受支持，未覆盖已有数据');
    for (const task of state.tasks || []) {
      if (task.status === 'running') {
        task.status = 'paused';
        task.last_execution_message = '上次运行已中断。请先确认发送情况，再手工继续，避免重复发送。';
        task.updated_at = now();
        interruptedTasksRecovered = true;
      }
    }
  } else {
    const timestamp = now();
    state = {
      version: 1, nextId: 2,
      config: { selectedProviderId: 'freellmapi-gateway', providers: [{ id: 'freellmapi-gateway', name: '免费云端模型池 · 自动择优', baseUrl: 'http://127.0.0.1:31415/v1', model: 'auto:smart', apiKey: '', apiStyle: 'chat-completions' }] },
      profile: { id: 1, username: 'local-user', display_name: '本地用户', company_name: '', email: '', mobile: '', mobile_change_sms_required: false, user_identity: 'local', user_identity_text: '独立本地版', membership_expire_at: 0, membership_expire_at_text: '本地运行，不使用官方会员', membership_is_long_term: false, balance: 0, recharge_balance: 0, gift_balance: 0, remaining_points: 0, points_balance: 0, total_spent: 0, total_request_count: 0 },
      agents: [{ id: 1, name: '本地通用助理', description: defaultStyle.service_goal, kind: 'custom', supported_platforms: [...platforms], style: { ...defaultStyle }, created_at: timestamp, updated_at: timestamp }],
      selectedAgents: Object.fromEntries(platforms.map(p => [p, 1])),
      rules: platforms.map(platform => ({ platform, reply_mode: 'allowlist', allow_titles: [], deny_titles: [], self_names: [], group_self_names: [], group_reply_enabled: false, schedule_enabled: false, schedule_start_hour: 9, schedule_end_hour: 18, time_zone_identifier: 'America/Toronto', updated_at: timestamp })),
      knowledge: [], resources: [], memories: [], tasks: [], requests: [], executions: [], debugEvents: [],
    };
  }
  const messageHistory = createDailyMessageHistory(dataDirectory);
  let messageHistoryError = '';
  let messageHistoryTimer;
  const syncMessageHistory = () => {
    clearTimeout(messageHistoryTimer);
    messageHistoryTimer = undefined;
    try {
      messageHistory.sync(state);
      messageHistoryError = '';
    } catch {
      messageHistoryError = '每日消息记录暂未写入，将在下次保存时重试。';
    }
  };
  const flushMessageHistory = () => {
    if (messageHistoryTimer) syncMessageHistory();
  };
  // Interactive replies commit canonical state before returning. The derived
  // daily export can be rebuilt from that state and combined across requests.
  const save = ({ deferMessageHistory = false } = {}) => {
    const temporary = `${statePath}.${process.pid}.${randomUUID()}.tmp`;
    writeFileSync(temporary, JSON.stringify(state, null, 2), { mode: 0o600 });
    renameSync(temporary, statePath);
    if (deferMessageHistory) {
      messageHistoryTimer ??= setTimeout(syncMessageHistory, 400).unref();
    } else {
      syncMessageHistory();
    }
  };
  const defaultsMigrated=migrateReceptionDefaults(state);
  if (!existsSync(statePath) || interruptedTasksRecovered || defaultsMigrated) save();
  else syncMessageHistory();
  const nextId = () => state.nextId++;
  const hydrateAgent = (agent, platform = agent.supported_platforms[0]) => ({
    ...agent, style: normalizeStyle(agent.style), platform, selected: state.selectedAgents[platform] === agent.id,
    can_edit: true, can_delete: true, can_duplicate: true, owner_label: '本机保存',
    knowledge_documents: state.knowledge.filter(k => k.agent_id === agent.id).map(({ text, chunks, storage_name, ...metadata }) => metadata),
    resources: state.resources.filter(r => r.agent_id === agent.id && r.purpose === 'agent'),
  });
  const listAgents = () => state.agents.flatMap(agent => agent.supported_platforms.map(p => hydrateAgent(agent, p)));
  const selectedAgent = platform => {
    const item = state.agents.find(a => a.id === state.selectedAgents[platform]);
    return item ? hydrateAgent(item, platform) : null;
  };
  const searchKnowledge = createKnowledgeSearch(state);
  const report = () => {
    const requests = state.requests.filter(record=>!record.observed_only);
    const latencies = requests.map(r => r.latency_ms).filter(Number.isFinite).sort((a, b) => a - b);
    const outcome = e => String(e.status || e.outcome || e.result || e.execution_status || '').toLowerCase();
    return {
      request_count: requests.length, reply_count: requests.filter(r => r.decision === 'reply').length,
      no_reply_count: requests.filter(r => r.decision === 'no_reply').length,
      sent_count: state.executions.filter(e => ['sent', 'success', 'reply_sent'].includes(outcome(e))).length,
      failed_count: requests.filter(r => r.error).length + state.executions.filter(e => ['failed', 'error'].includes(outcome(e))).length,
      assisted_count: state.executions.filter(e => outcome(e) === 'assisted').length,
      edited_count: state.executions.filter(e => e.edited === true || outcome(e) === 'edited').length,
      attachment_count: state.executions.reduce((sum, e) => sum + (Number(e.attachment_count) || 0), 0),
      average_latency_milliseconds: latencies.length ? Math.round(latencies.reduce((s, n) => s + n, 0) / latencies.length) : 0,
      p95_latency_milliseconds: latencies.length ? latencies[Math.min(latencies.length - 1, Math.ceil(latencies.length * 0.95) - 1)] : 0,
      points_used: 0, platform_requests: Object.fromEntries(platforms.map(p => [p, requests.filter(r => r.platform === p).length])),
    };
  };
  return { state, save, nextId, hydrateAgent, listAgents, selectedAgent, searchKnowledge, report, token, tokenPath, dataDirectory, statePath,
    messageHistoryStatus: () => {
      flushMessageHistory();
      return { ...messageHistory.status(), error: messageHistoryError };
    },
    syncMessageHistory, flushMessageHistory };
}
