import { poolConfiguration, poolStatus, recordPoolProbe } from './model-pool.mjs';
import { existsSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { readFile, writeFile, unlink } from 'node:fs/promises';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createStore, platforms, now, normalizeStyle, rootDirectory } from './store.mjs';
import { createGatewayStatus } from './gateway-status.mjs';
import { checkInference } from './model-check.mjs';
import { knowledgeChunks } from './knowledge-index.mjs';
import { createKnowledgeService } from './knowledge-service.mjs';
import { createTeachingService } from './teaching-service.mjs';
import { createInboxService } from './inbox-service.mjs';
import { messageContext } from './message-context.mjs';
import { createChatLibrary } from './chat-library.mjs';
import { createLocalChatsService } from './local-chats-service.mjs';
import { createProductBrowser } from './chat-product-search.mjs';
import { createSalesOrderService } from './sales-order.mjs';
import release from '../release.mjs';
import { replyPolicy, validateReplyPolicy } from './reply-policy.mjs';
import { createRecognitionService } from './wechat-recognition-service.mjs';
import { createReceptionService, receptionModelConfig } from './reception-service.mjs';
import { createLightingCatalogSearch } from './lighting-sales.mjs';
import { createLayaService } from './laya-service.mjs';
import { layaNavigation } from './laya-navigation.mjs';
import { finishTaskBatch, normalizeSchedule, scheduleTaskForCreate, taskIsDue } from './task-schedule.mjs';

const HOST = '127.0.0.1';
const PORT = 18745;
const maxBodyBytes = 205 * 1024 * 1024;
const executeFile = promisify(execFile);
const knowledgeFormats = ['txt', 'md', 'markdown', 'csv', 'json', 'pdf', 'docx', 'xlsx', 'pptx', 'rtf'];
const ok = (data = {}, msg = '本地操作完成') => ({ status: true, msg, data });
const fail = (message, statusCode = 400, code = 'LOCAL_REQUEST_FAILED') => Object.assign(new Error(message), { statusCode, code });
const list = value => Array.isArray(value) ? value.map(String).map(s => s.trim()).filter(Boolean) : [];
const supportedPlatform = value => {
  if (!platforms.includes(value)) throw fail('不支持的平台');
  return value;
};

function ensureTaskSchedule(task) {
  if (task.schedule && typeof task.schedule === 'object') {
    task.schedule = normalizeSchedule(task.schedule, { fallbackTimeZone: task.time_zone_identifier || 'America/Toronto' });
  } else {
    task.schedule = normalizeSchedule({ kind: 'once', timeZone: task.time_zone_identifier || 'America/Toronto' });
  }
  task.time_zone_identifier = task.schedule.timeZone;
  task.next_run_at = Number(task.scheduled_at) || null;
  if (!Array.isArray(task.execution_history)) task.execution_history = [];
  if (typeof task.last_execution_status !== 'string') task.last_execution_status = '';
  if (!Number.isFinite(Number(task.failure_count))) task.failure_count = 0;
  return task;
}

function nextTaskDueAt(tasks, current) {
  const values = tasks.filter(task => ['scheduled', 'waitingForPlatform'].includes(task.status)).map(task => Number(task.scheduled_at)).filter(Number.isFinite);
  return Math.min(...values, current + 30);
}
function planTask(body) {
  try { return scheduleTaskForCreate(body, now()); }
  catch (error) { if (error?.statusCode) throw error; throw fail(error?.message || '任务计划无效', 400, 'INVALID_TASK_SCHEDULE'); }
}
function validateProvider(raw, previous) {
  const baseUrl = String(raw.baseUrl || raw.endpoint || '').trim().replace(/\/+$/, '');
  let endpoint;
  try { endpoint = new URL(baseUrl); } catch { throw fail('API地址格式无效'); }
  if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.hash || endpoint.search) throw fail('API地址只支持无用户名、密码、查询参数的HTTP或HTTPS地址');
  const host = endpoint.hostname.toLowerCase();
  if (host === 'bh-chatgpt.com' || host.endsWith('.bh-chatgpt.com') || host === 'chantgpt.cn' || host.endsWith('.chantgpt.cn')) throw fail('独立本地版不会连接一见AI官方服务器');
  const apiStyle = String(raw.apiStyle || 'chat-completions');
  if (!['chat-completions', 'responses'].includes(apiStyle)) throw fail('API类型必须为chat-completions或responses');
  const model = String(raw.model || '').trim();
  if (!model) throw fail('请填写模型名称');
  return { id: String(raw.id || randomUUID()), name: String(raw.name || model).trim().slice(0, 120), baseUrl, model, apiStyle,
    supportsVision: raw.supportsVision === undefined ? previous?.supportsVision !== false : raw.supportsVision === true,
    ...((raw.poolOnly ?? previous?.poolOnly) === true ? { poolOnly: true } : {}),
    ...((raw.requiresApiKey ?? previous?.requiresApiKey) === true ? { requiresApiKey: true } : {}),
    ...((raw.freePromotion ?? previous?.freePromotion) === true ? { freePromotion: true } : {}),
    ...(Number.isSafeInteger(raw.contextTokens ?? previous?.contextTokens) &&
      (raw.contextTokens ?? previous?.contextTokens) > 0 ? { contextTokens: raw.contextTokens ?? previous?.contextTokens } : {}),
    apiKey: raw.clearApiKey ? '' : (typeof raw.apiKey === 'string' && raw.apiKey && !raw.apiKey.startsWith('••') ? raw.apiKey : previous?.apiKey || '') };
}
function publicConfig(config) {
  return { ...config, modelPool: poolConfiguration(config), providers: config.providers.map(({ apiKey, ...provider }) => ({ ...provider, hasApiKey: Boolean(apiKey) })) };
}
function secureFile(store, storageName) {
  if (typeof storageName !== 'string' || !/^[a-f0-9-]{36}\.[a-z0-9]{1,12}$/i.test(storageName)) throw fail('文件路径无效', 400);
  const file = path.resolve(store.dataDirectory, 'files', storageName);
  if (!file.startsWith(path.resolve(store.dataDirectory, 'files') + path.sep)) throw fail('文件路径无效', 400);
  return file;
}
async function readBody(req) {
  const length = Number(req.headers['content-length'] || 0);
  if (length > maxBodyBytes) throw fail('请求内容超过205MB', 413);
  let size = 0; const chunks = [];
  for await (const chunk of req) { size += chunk.length; if (size > maxBodyBytes) throw fail('请求内容超过205MB', 413); chunks.push(chunk); }
  const bytes = Buffer.concat(chunks); const contentType = String(req.headers['content-type'] || '');
  if (contentType.startsWith('multipart/form-data')) {
    const form = await new Request(`http://${HOST}:${PORT}/`, { method: 'POST', headers: { 'content-type': contentType }, body: bytes }).formData();
    return Object.fromEntries(form);
  }
  if (contentType.startsWith('application/x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(bytes.toString('utf8')));
  if (!bytes.length) return {};
  try { return JSON.parse(bytes.toString('utf8')); } catch { throw fail('请求JSON无效'); }
}
function responseDecision(result) {
  if (result.local_decision?.decision) return result.local_decision.decision;
  if (typeof result.output_text === 'string') { try { return JSON.parse(result.output_text).decision || ''; } catch {} }
  for (const output of result.output || []) for (const c of output.content || []) if (c.text) { try { return JSON.parse(c.text).decision || ''; } catch {} }
  return '';
}
function pagination(items, query) {
  const page = Math.max(1, Number(query.get('page')) || 1); const page_size = Math.min(100, Math.max(1, Number(query.get('page_size')) || 20));
  return { items: items.slice((page - 1) * page_size, page * page_size), pagination: { total: items.length, page, page_size } };
}
async function extractDocument(filePath, extension) {
  let stdout;
  try {
    ({ stdout } = await executeFile(existsSync(path.join(rootDirectory,'runtime/laya-python/python.exe')) ? path.join(rootDirectory,'runtime/laya-python/python.exe') : (process.env.LUMAFLOW_DOCUMENT_PYTHON || (existsSync('D:/Anaconda/python.exe') ? 'D:/Anaconda/python.exe' : 'python')), [fileURLToPath(new URL('./document-extract.py', import.meta.url)), filePath, '--format', extension], {
      encoding: 'utf8', timeout: 45000, maxBuffer: 20 * 1024 * 1024, windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
    }));
  } catch { throw fail('本机文档提取失败或超时，请拆分文档或导出为UTF-8文本再试', 415, 'LOCAL_DOCUMENT_EXTRACTION_FAILED'); }
  let result;
  try { result = JSON.parse(stdout); } catch { throw fail('本机文档提取程序返回格式无效', 415, 'LOCAL_DOCUMENT_EXTRACTION_FAILED'); }
  if (!result.ok) throw fail(result.error || '文档文字无法读取', 415, 'LOCAL_DOCUMENT_EXTRACTION_FAILED');
  return result;
}

export function createLocalServer({ dataDirectory = path.join(rootDirectory, 'data'), replyHandler, port = PORT, recognitionCapture, recognitionRecognize, previewHandler, layaService } = {}) {
  const store = createStore(dataDirectory);
  const { state } = store;
  const gatewayStatus = createGatewayStatus();
  const laya = layaService || createLayaService();
  const knowledgeService = createKnowledgeService({ store, extractDocument });
  const recognitionService = createRecognitionService({store,capture:recognitionCapture,recognize:recognitionRecognize});
  const findLighting = createLightingCatalogSearch(store.state);
  const receptionService = createReceptionService({store,generate:previewHandler,findLighting});
  const inboxService = createInboxService({ store });
  const chatLibrary = createChatLibrary({ store, extractDocument });
  const localChatsService = createLocalChatsService({ store, generate: chatLibrary.generate, references: chatLibrary.references });
  const browseProducts = createProductBrowser(store);
  const salesOrders = createSalesOrderService(store);
  let teachingServicePromise;
  const getTeachingService = () => teachingServicePromise ||= createTeachingService({ dataDirectory: store.dataDirectory,
    agentExists: id => state.agents.some(agent => agent.id === id),
    analyzeFrames: async args => (await import('./model-adapter.mjs')).analyzeProcedureFrames({ ...args, config: state.config }) });
  let probeRunning = false;
  const replyPreviews = new Map();
  let archiveService;
  const getArchiveService = async () => {
    if (!archiveService) {
      const module = await import('./archive-service.mjs');
      archiveService = module.createArchiveService({ dataDirectory: store.dataDirectory, state, save: store.save,
        generateText: async ({ prompt, system, signal }) => (await import('./model-adapter.mjs')).generateText({ prompt, system, config: state.config, signal }) });
    }
    return archiveService;
  };
  async function route(req, res, url) {
    const p = url.pathname; const method = req.method; const query = url.searchParams;
    if (method === 'GET' && p === '/local/design-system.css') {
      res.setHeader('content-type', 'text/css; charset=utf-8');
      res.setHeader('cache-control', 'no-cache');
      return res.end(await readFile(new URL('../branding/design-system.css', import.meta.url)));
    }
    if (method === 'GET' && ['/local/interactions.css', '/local/settings-interactions.js'].includes(p)) {
      const css = p.endsWith('.css');
      res.setHeader('content-type', css ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8');
      res.setHeader('cache-control', 'no-cache');
      return res.end(await readFile(new URL(css ? '../branding/interactions.css' : './settings-interactions.js', import.meta.url)));
    }
    if (method === 'GET' && p === '/local/health') {
      if (String(req.headers.accept || '').includes('text/html')) {
        res.setHeader('content-security-policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'self' file:; base-uri 'none'");
        res.setHeader('content-type', 'text/html; charset=utf-8');
        return res.end(await readFile(new URL('./lumaflow-settings.html', import.meta.url)));
      }
      return ok({ service: 'YiJian Local', product: release.product, version: release.version, local_only: true, model_configured: Boolean(state.config.selectedProviderId) }, 'LumaFlow 本机服务运行中');
    }
    const authorization = String(req.headers.authorization || '');
    const supplied = Buffer.from(authorization.startsWith('Bearer ') ? authorization.slice(7) : ''); const expected = Buffer.from(store.token);
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) throw fail('需要本地访问令牌', 401, 'LOCAL_AUTH_REQUIRED');
    const body = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) ? await readBody(req) : {};
    if (p === '/local/tasks/preview' && method === 'POST') {
      const planned = planTask(body);
      return ok({ schedule: planned.schedule, scheduled_at: planned.scheduledAt, next_run_at: planned.scheduledAt }, '已计算下一次发送时间');
    }
    if (p === '/local/laya/status' && method === 'GET') return ok(laya.status());
    if (p === '/local/laya/start' && method === 'POST') return ok(await laya.start());
    if (p === '/local/laya/decide' && method === 'POST') {
      if (!body.questions || typeof body.questions !== 'object' || Array.isArray(body.questions) || Object.keys(body.questions).length > 8) throw fail('请提供1至8个判断问题。');
      return ok(await laya.decide(body.state, body.questions, { signal: req.localAbortSignal, timeoutMs: 5000 }));
    }
    if (p.startsWith('/local/wechat/history/')) throw fail('公开版已停用微信历史读取', 404, 'FEATURE_DISABLED');
    if (p.startsWith('/local/wechat/')) return ok(await recognitionService.handle({pathname:p,method,body,signal:req.localAbortSignal}));
    const previewRoute = /^\/local\/reception\/preview\/(yj_[a-f0-9-]{36})$/i.exec(p);
    if (method === 'GET' && previewRoute) return ok({ preview: replyPreviews.get(previewRoute[1])?.text ?? null });
    if (p==='/local/reception'||p.startsWith('/local/reception/'))return ok(await receptionService.handle({pathname:p,method,body,signal:req.localAbortSignal}));
    if (p === '/local/inbox' || p.startsWith('/local/inbox/')) return ok(inboxService.handle({ pathname: p, method, query, body }));
    if (p === '/local/chats/models' && method === 'GET') return ok(chatLibrary.models());
    if (p === '/local/chats/catalog' && method === 'GET') return ok(await browseProducts(query));
    if (p === '/local/chats/orders/export' && method === 'POST') return ok(await salesOrders.exportOrder(body));
    if (p === '/local/chats/orders' && method === 'GET') return ok({ orders: salesOrders.list(query.get('q') || '') });
    if (/^\/local\/chats\/orders\/[a-f0-9-]{36}$/i.test(p) && method === 'GET') return ok(salesOrders.lookup(p.split('/').at(-1)));
    if (p === '/local/chats/library' || p.startsWith('/local/chats/library/')) return ok(await chatLibrary.handle({ pathname: p, method, query, body }));
    if (p === '/local/chats' || p.startsWith('/local/chats/')) return ok(await localChatsService.handle({ pathname: p, method, query, body, signal: req.localAbortSignal }));
    if (p === '/local/knowledge' || p.startsWith('/local/knowledge/') || p === '/local/teaching' || p.startsWith('/local/teaching/')) {
      const service = p.startsWith('/local/teaching') ? await getTeachingService() : knowledgeService;
      const result = await service.handle({ pathname: p, method, query, body, signal: req.localAbortSignal });
      if (result.bytes) {
        res.setHeader('content-type', result.contentType || 'application/octet-stream');
        res.setHeader('content-length', result.bytes.length);
        res.setHeader('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(result.fileName || 'download')}`);
        return res.end(result.bytes);
      }
      return ok(result.data, result.message);
    }
    const session = () => ({ token: store.token, expires_at: now() + 366 * 86400, profile: state.profile, local: true });
    if (method === 'GET' && p === '/local/session') return ok(session());
    if (p === '/local/reply-policy' && ['GET', 'PUT'].includes(method)) {
      const agent = state.agents.find(item => item.id === Number(query.get('agent_id')));
      if (!agent) throw fail('Agent不存在', 404);
      if (method === 'PUT') { agent.reply_policy = validateReplyPolicy(body, state.resources, agent.id); agent.updated_at = now(); store.save(); }
      return ok({ policy: replyPolicy({ ...agent.reply_policy, company_name: agent.reply_policy?.company_name || state.profile.company_name }),
        images: state.resources.filter(item => item.agent_id === agent.id && item.purpose === 'agent' && item.kind === 'image').map(item => ({ id: item.id, name: item.name || item.file_name })) });
    }
    if (method === 'GET' && p === '/local/config') return ok({ config: publicConfig(state.config), capabilities: { knowledge_formats: knowledgeFormats, knowledge_ocr: false, legacy_binary_office: false, chat_archive: 'local_txt_zip', memory_auto_summarization: 'local_decision_log', learning: false } });
    if (method === 'GET' && p === '/local/model-pool/status') return ok(poolStatus(state.config));
    if (method === 'GET' && p === '/local/gateway/status') {
      const selected = state.config.providers.find(item => item.id === state.config.selectedProviderId);
      return ok({ ...await gatewayStatus(), selected: selected ? { id: selected.id, name: selected.name, model: selected.model, baseUrl: selected.baseUrl } : null });
    }
    if (method === 'POST' && p === '/local/providers/inference-test') {
      if (probeRunning) throw fail('已有一个模型测试正在进行，请等待结果。', 409);
      if (!['text', 'vision'].includes(body.mode)) throw fail('请选择文字测试或视觉测试');
      const saved = state.config.providers.find(item => item.id === (body.providerId || state.config.selectedProviderId));
      const provider = body.provider ? validateProvider(body.provider, saved) : saved;
      if (!provider) throw fail('模型连接不存在');
      if (provider.requiresApiKey && !provider.apiKey) throw fail('请先在模型与 API 中填写此连接的 API Key。');
      if (body.mode === 'vision' && provider.supportsVision === false) throw fail('此连接未配置图片理解能力。');
      const probeConfig = state.config;
      const savedConnection = !body.provider;
      probeRunning = true;
      try {
        const result = await checkInference({ provider, mode: body.mode, signal: req.localAbortSignal });
        if (savedConnection) recordPoolProbe(probeConfig, provider.id, body.mode, result.verified);
        return ok(result);
      } catch (error) {
        if (savedConnection && !req.localAbortSignal.aborted) recordPoolProbe(probeConfig, provider.id, body.mode, false);
        throw error;
      }
      finally { probeRunning = false; }
    }
    if (method === 'PUT' && p === '/local/config') {
      const source = body.config || body;
      if (!Array.isArray(source.providers) || !source.providers.length || source.providers.length > 30) throw fail('需要1至30个模型连接');
      const providers = source.providers.map(raw => validateProvider(raw, state.config.providers.find(item => item.id === raw.id)));
      if (new Set(providers.map(item => item.id)).size !== providers.length) throw fail('模型连接ID重复');
      const selectedProviderId = String(source.selectedProviderId || providers[0].id);
      if (!providers.some(item => item.id === selectedProviderId)) throw fail('选中的模型连接不存在');
      const rawPool = source.modelPool ?? state.config.modelPool ?? { enabled: false, providerIds: [] };
      if (typeof rawPool !== 'object' || rawPool === null || Array.isArray(rawPool) || typeof rawPool.enabled !== 'boolean' || !Array.isArray(rawPool.providerIds) || rawPool.providerIds.some(id => typeof id !== 'string')) throw fail('自动选择池配置无效');
      const modelPool = { enabled: rawPool.enabled, providerIds: [...new Set(rawPool.providerIds)].filter(id => providers.some(provider => provider.id === id)) };
      if (source.modelPool && rawPool.providerIds.some(id => !providers.some(provider => provider.id === id))) throw fail('选择池包含不存在的连接');
      if (modelPool.enabled && !modelPool.providerIds.length) throw fail('请先为自动选择池添加至少一个连接');
      const previousConfig = state.config;
      state.config = { selectedProviderId, providers, modelPool };
      const previousWechat = state.wechatReplyProviderId;
      if (previousWechat && !providers.some(p => p.id===previousWechat)) state.wechatReplyProviderId='';
      try { store.save(); }
      catch (error) { state.config = previousConfig; state.wechatReplyProviderId=previousWechat; throw error; }
      return ok({ config: publicConfig(state.config) }, '模型设置已保存在本机');
    }
    if (method === 'POST' && ['/local/providers/test', '/local/test-provider'].includes(p)) {
      const saved = state.config.providers.find(item => item.id === (body.providerId || state.config.selectedProviderId));
      const provider = body.provider ? validateProvider(body.provider, saved) : saved;
      if (!provider) throw fail('模型连接不存在');
      try {
        const response = await fetch(`${provider.baseUrl}/models`, { headers: provider.apiKey ? { authorization: `Bearer ${provider.apiKey}` } : {}, redirect: 'error', signal: AbortSignal.timeout(12000) });
        if (!response.ok) throw fail(`模型服务返回HTTP ${response.status}`, 502, 'MODEL_HEALTH_FAILED');
        const result = await response.json(); const models = Array.isArray(result.data) ? result.data.map(item => String(item.id || '')).filter(Boolean) : [];
        return ok({ reachable: true, models, selected_model: provider.model, model_listed: models.includes(provider.model), routing_alias: /^auto(?::|$)/.test(provider.model), inference_verified: false }, '已连接模型服务；此检测不代表已验证视觉回复');
      } catch (error) { if (error.statusCode) throw error; throw fail('无法连接模型服务，请检查地址和服务是否启动', 502, 'MODEL_HEALTH_FAILED'); }
    }
    if (!p.startsWith('/client/yijian/')) throw fail('本地接口不存在', 404, 'LOCAL_NOT_FOUND');
    const endpoint = p.slice('/client/yijian/'.length);
    if (endpoint.startsWith('archive/')) {
      const service = await getArchiveService();
      const result = await service.handle({ endpoint, method, query, body, req });
      if (result) {
        if (result.bytes) { res.setHeader('content-type', result.contentType || 'application/octet-stream'); res.setHeader('content-length', result.bytes.length); res.setHeader('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(result.fileName || 'download')}`); return res.end(result.bytes); }
        if (result.statusCode) res.statusCode = result.statusCode;
        return ok(result.data, result.msg);
      }
    }
    if (endpoint === 'legal-article' && method === 'GET') {
      const { localLegalArticle } = await import('./archive-service.mjs');
      const article = localLegalArticle(query.get('article_key'));
      if (!article) throw fail('本地说明文档不存在', 404);
      return ok({ article }, '本地使用与隐私说明');
    }
    if (['login', 'register'].includes(endpoint) && method === 'POST') return ok(session(), '已进入独立本地身份');
    if (endpoint === 'profile' && method === 'GET') return ok({ profile: { ...state.profile, total_request_count: state.requests.filter(record=>!record.observed_only).length } });
    if (endpoint === 'profile/update' && method === 'POST') {
      for (const key of ['display_name', 'company_name', 'email', 'mobile']) if (typeof body[key] === 'string') state.profile[key] = body[key].slice(0, 500);
      store.save(); return ok({ profile: state.profile }, '本地资料已保存');
    }
    if (endpoint === 'logout' && method === 'POST') return ok({}, '已退出本地工作台；本地数据已保留');
    if (endpoint.startsWith('wechat/') || ['send-sms-code', 'forgot-password', 'change-password'].includes(endpoint)) throw fail('独立本地版不使用官方扫码或短信登录，请使用本地身份', 501, 'LOCAL_UNSUPPORTED');
    if (endpoint === 'desktop/update' && method === 'GET') return ok({ app_id: 'com.lumaflow.local', current_version: release.version, latest_version: release.version, has_update: false, enabled: false, mandatory: false, title: release.product + ' ' + release.label, release_notes: '通过 GitHub Releases 手动核对和下载版本。', download_url: '', release_page: release.releasePage });
    if (endpoint === 'agents' && method === 'GET') return ok({ agents: store.listAgents() });
    if (endpoint === 'agents/select' && method === 'POST') {
      const platform = supportedPlatform(body.platform); const agent = state.agents.find(a => a.id === Number(body.agent_id) && a.supported_platforms.includes(platform));
      if (!agent) throw fail('Agent不存在或不支持此平台', 404);
      state.selectedAgents[platform] = agent.id; store.save(); return ok({ agent: store.hydrateAgent(agent, platform) });
    }
    if (['agents/create', 'agents/update', 'agents/duplicate'].includes(endpoint) && method === 'POST') {
      let agent;
      if (endpoint === 'agents/duplicate') {
        const source = state.agents.find(a => a.id === Number(body.agent_id)); if (!source) throw fail('Agent不存在', 404);
        agent = { ...structuredClone(source), id: store.nextId(), name: `${source.name} 副本`, created_at: now(), updated_at: now() }; state.agents.push(agent);
        // A duplicate reuses behavior only; knowledge and files remain attached to their actual owner.
      } else {
        const name = String(body.name || '').trim(); if (!name) throw fail('请填写Agent名称');
        const supported = list(body.supported_platforms).filter(item => platforms.includes(item)); if (!supported.length) throw fail('至少选择一个平台');
        if (endpoint === 'agents/update') { agent = state.agents.find(a => a.id === Number(body.agent_id)); if (!agent) throw fail('Agent不存在', 404); }
        else { agent = { id: store.nextId(), created_at: now(), kind: 'custom' }; state.agents.push(agent); }
        Object.assign(agent, { name: name.slice(0, 200), description: String(body.description || ''), supported_platforms: supported, style: normalizeStyle(body.style), updated_at: now() });
        for (const platform of platforms) if (state.selectedAgents[platform] === agent.id && !supported.includes(platform)) delete state.selectedAgents[platform];
      }
      store.save(); return ok({ agent: store.hydrateAgent(agent) }, endpoint === 'agents/duplicate' ? '已复制Agent设置；知识库和资料需要另行添加' : 'Agent设置已保存在本机');
    }
    if (endpoint === 'agents/delete' && method === 'POST') {
      const id = Number(body.agent_id); if (!state.agents.some(a => a.id === id)) throw fail('Agent不存在', 404);
      const files = [...state.knowledge, ...state.resources].filter(item => item.agent_id === id);
      state.agents = state.agents.filter(a => a.id !== id); state.knowledge = state.knowledge.filter(a => a.agent_id !== id); state.resources = state.resources.filter(a => a.agent_id !== id);
      for (const platform of platforms) if (state.selectedAgents[platform] === id) delete state.selectedAgents[platform];
      store.save(); for (const file of files) await unlink(secureFile(store, file.storage_name)).catch(() => {}); return ok();
    }
    if (endpoint === 'agents/optimize-purpose' && method === 'POST') {
      const purpose = String(body.purpose || '').trim(); if (!purpose) throw fail('请先填写服务范围');
      const { generateText } = await import('./model-adapter.mjs');
      const generated = await generateText({ config: state.config, signal: AbortSignal.any([AbortSignal.timeout(180000), req.localAbortSignal]), system: '你协助用户整理业务Agent的服务范围。保持用户事实、权限和意图，不补充未提供的功能或承诺。只返回润色后的服务范围正文，不要额外解释。', prompt: `Agent模板：${String(body.templateName || '通用Agent')}\n平台：${String(body.platformNames || '')}\n用户原文：\n${purpose.slice(0, 12000)}` });
      return ok({ optimized_purpose: generated.text }, '已使用你选择的模型整理服务范围，请核对后保存');
    }
    if (endpoint === 'reply-rules' && method === 'GET') return ok({ rules: state.rules });
    if (endpoint === 'reply-rules/save' && method === 'POST') {
      const platform = supportedPlatform(body.platform); const rule = state.rules.find(r => r.platform === platform);
      Object.assign(rule, { ...(platform==='wechat' && ['all_unread','mentions'].includes(body.group_unread_mode)?{ group_unread_mode:body.group_unread_mode }:{}), reply_mode: body.reply_mode === 'all' ? 'all' : 'allowlist', allow_titles: list(body.allow_titles), deny_titles: list(body.deny_titles), self_names: list(body.self_names), group_self_names: list(body.group_self_names), group_reply_enabled: body.group_reply_enabled === true, schedule_enabled: body.schedule_enabled === true, schedule_start_hour: Math.min(23, Math.max(0, Number(body.schedule_start_hour) || 0)), schedule_end_hour: Math.min(24, Math.max(0, Number(body.schedule_end_hour) || 0)), time_zone_identifier: String(body.time_zone_identifier || 'America/Toronto'), updated_at: now() });
      store.save(); return ok({ rule });
    }
    if (endpoint === 'memories' && method === 'GET') {
      const keyword = String(query.get('keyword') || '').toLowerCase(); const platform = query.get('platform');
      const found = state.memories.filter(m => (!platform || m.platform === platform) && (!keyword || `${m.conversation_title} ${m.summary}`.toLowerCase().includes(keyword)));
      const page = pagination(found, query); return ok({ memories: page.items, pagination: page.pagination });
    }
    if (endpoint === 'memories/save' && method === 'POST') {
      let memory = state.memories.find(m => m.id === Number(body.memory_id));
      if (!memory && body.memory_id) throw fail('记忆不存在', 404);
      if (!memory) { memory = { id: store.nextId(), conversation_id: store.nextId(), platform: supportedPlatform(body.platform || 'wechat'), conversation_title: String(body.conversation_title || '手工记忆'), summary_until_message_id: 0, source_message_count: 0, last_summarized_at: 0 }; state.memories.push(memory); }
      Object.assign(memory, { summary: String(body.summary || '').slice(0, 100000), user_edited: true, updated_at: now() }); store.save(); return ok({ memory });
    }
    if (endpoint === 'memories/delete' && method === 'POST') { const id = Number(body.memory_id); if (!state.memories.some(m => m.id === id)) throw fail('记忆不存在', 404); state.memories = state.memories.filter(m => m.id !== id); store.save(); return ok(); }
    if (endpoint === 'memories/process' && method === 'POST') {
      let processed = 0; let skipped = 0;
      for (const record of state.requests.filter(item => !item.memory_processed_at)) {
        record.memory_processed_at = now();
        if (record.error || record.decision !== 'reply' || !record.conversation_title || (!record.incoming_summary && !record.draft_text)) { skipped++; continue; }
        let memory = state.memories.find(item => item.platform === record.platform && item.conversation_title === record.conversation_title && (!record.conversation_external_id || item.conversation_external_id === record.conversation_external_id));
        if (!memory) {
          memory = { id: store.nextId(), conversation_id: store.nextId(), platform: record.platform, conversation_title: record.conversation_title, conversation_external_id: record.conversation_external_id || '', summary: '', summary_until_message_id: 0, source_message_count: 0, user_edited: false, last_summarized_at: 0, updated_at: now(), local_events: [] };
          state.memories.push(memory);
        }
        const receipt = state.executions.find(item => item.request_id && item.request_id === record.model_request_id && ['sent', 'success', 'reply_sent'].includes(String(item.status || item.outcome || item.result || item.execution_status || '').toLowerCase()));
        const item = { occurred_at: record.occurred_at, incoming_summary: record.incoming_summary || '', reply_text: record.draft_text || '', reply_state: receipt ? 'local_execution_reported_sent' : 'generated_draft_unconfirmed' };
        memory.local_events = [...(memory.local_events || []), item].slice(-12);
        const summary = ['本地对话决策记录摘要（非完整聊天历史；未训练模型）', ...memory.local_events.map(event => `${new Date(event.occurred_at * 1000).toISOString()}\n客户来信摘要：${event.incoming_summary || '无'}\n${event.reply_state === 'local_execution_reported_sent' ? '本地执行器报告已发送（未验证网络送达）' : '助理生成的待审核草稿（未确认发送）'}：${event.reply_text || '附件或无文字'}`)].join('\n\n').slice(-16000);
        if (!memory.user_edited) memory.summary = summary;
        else memory.local_generated_summary = summary;
        memory.local_decision_count = (memory.local_decision_count || 0) + 1; memory.last_summarized_at = now(); memory.updated_at = now(); processed++;
      }
      if (processed || skipped) store.save();
      return ok({ processed, skipped, learned: false, method: 'local_decision_log' }, processed ? '已整理本机实际决策记录；没有进行模型训练' : '没有待整理的已识别会话记录');
    }
    if (endpoint === 'knowledge/search' && method === 'GET') return ok({ matches: store.searchKnowledge(Number(query.get('agent_id')), query.get('query') || '') });
    if (['knowledge/upload', 'resources/upload'].includes(endpoint) && method === 'POST') {
      const file = body.file; if (!file || typeof file.arrayBuffer !== 'function') throw fail('请选择文件');
      const isKnowledge = endpoint === 'knowledge/upload'; const limit = (isKnowledge ? 30 : 200) * 1024 * 1024;
      if (!file.size || file.size > limit) throw fail(`文件必须在${isKnowledge ? 30 : 200}MB以内`);
      const agentId = Number(body.agent_id || 0); if ((isKnowledge || body.purpose !== 'task') && !state.agents.some(a => a.id === agentId)) throw fail('Agent不存在', 404);
      const fileName = path.basename(String(file.name || 'file').replaceAll('\\', '/')); const extension = path.extname(fileName).slice(1).toLowerCase();
      if (isKnowledge && !knowledgeFormats.includes(extension)) throw fail('本地知识库支持TXT、Markdown、CSV、JSON、PDF、DOCX、XLSX、PPTX、RTF。旧版DOC/XLS/PPT请先另存为现代Office格式或文本。', 415, 'LOCAL_FORMAT_UNSUPPORTED');
      const bytes = Buffer.from(await file.arrayBuffer()); const storage_name = `${randomUUID()}.${/^[a-z0-9]{1,12}$/.test(extension) ? extension : 'bin'}`;
      const metadata = { id: isKnowledge ? store.nextId() : randomUUID(), agent_id: agentId, name: String(body.name || fileName), file_name: fileName, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), storage_name, created_at: now(), updated_at: now() };
      if (isKnowledge) {
        const existing = state.knowledge.find(item => item.agent_id === agentId && item.sha256 === metadata.sha256);
        if (existing) { const { text, chunks, storage_name, ...document } = existing; return ok({ document, unchanged: true }, '相同文件已经存在，未重复导入'); }
        let text; let extraction = { method: 'UTF-8文本读取', limitations: [] }; const savedFile = secureFile(store, storage_name);
        if (['pdf', 'docx', 'xlsx', 'pptx', 'rtf'].includes(extension)) {
          await writeFile(savedFile, bytes, { mode: 0o600 });
          try {
            extraction = await extractDocument(savedFile, extension); text = extraction.text;
            if (extraction.chunks) extraction.chunks = extraction.chunks.map(chunk => ({ ...chunk, text: chunk.text.replace('原始文件：' + storage_name, '原始文件：' + fileName) }));
          }
          catch (error) { await unlink(savedFile).catch(() => {}); throw error; }
        } else {
          try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); if (extension === 'json') text = JSON.stringify(JSON.parse(text), null, 2); } catch { throw fail('文本知识文件必须是有效UTF-8；JSON文件还需符合JSON格式', 415); }
          await writeFile(savedFile, bytes, { mode: 0o600 });
        }
        const chunks = knowledgeChunks(text, extension, extraction);
        Object.assign(metadata, { text, chunks, chunk_count: chunks.length, sheet_count: extraction.sheets?.length, sheets: extraction.sheets,
          cell_count: extraction.cells, embedded_images: extraction.embedded_images, formula_count: extraction.formulas,
          source_url: typeof body.source_url === 'string' ? body.source_url.slice(0, 2000) : '',
          customer_scope: typeof body.customer_scope === 'string' ? body.customer_scope.slice(0, 100) : '',
          usage_note: typeof body.usage_note === 'string' ? body.usage_note.slice(0, 2000) : '',
          extraction_status: text.trim() ? 'ready' : 'empty', index_status: text.trim() ? 'ready' : 'empty', status: text.trim() ? 'ready' : 'empty', extraction_method: extraction.method, extraction_limitations: extraction.limitations, extraction_message: text.trim() ? `本地索引已就绪：${chunks.length} 个来源片段；未做OCR` : '没有可提取文字；扫描件或图片需要先做OCR' });
        state.knowledge.push(metadata); store.save(); const { text: privateText, chunks: privateChunks, storage_name: privatePath, ...document } = metadata;
        return ok({ document }, text.trim() ? '已保存全部可读取文字并建立来源索引；图片保留在原件中' : '已保存原文件，但未提取到文字，没有建立可检索索引');
      }
      const kind = body.kind === 'image' ? 'image' : 'file'; if (kind === 'image' && !['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'].includes(extension)) throw fail('图片资料必须为PNG、JPG、WEBP、GIF或BMP');
      Object.assign(metadata, { purpose: body.purpose === 'task' ? 'task' : 'agent', kind, content_description: String(body.content_description || ''), usage_scenario: String(body.usage_scenario || ''), restrictions: String(body.restrictions || ''), version_or_expiry: String(body.version_or_expiry || ''), download_ticket: randomUUID(), mime_type: file.type || 'application/octet-stream' });
      await writeFile(secureFile(store, storage_name), bytes, { mode: 0o600 }); state.resources.push(metadata); store.save(); return ok({ resource: metadata }, '文件已保存在本机');
    }
    if (['knowledge/delete', 'resources/delete'].includes(endpoint) && method === 'POST') {
      const collection = endpoint.startsWith('knowledge') ? 'knowledge' : 'resources'; const id = collection === 'knowledge' ? Number(body.document_id) : String(body.resource_id);
      const item = state[collection].find(r => r.id === id); if (!item) throw fail('文件不存在', 404);
      state[collection] = state[collection].filter(r => r.id !== id); store.save(); await unlink(secureFile(store, item.storage_name)).catch(() => {}); return ok();
    }
    if (endpoint === 'resources' && method === 'GET') return ok({ resources: state.resources.filter(r => (!query.get('purpose') || r.purpose === query.get('purpose')) && (!Number(query.get('agent_id')) || r.agent_id === Number(query.get('agent_id')))) });
    if (endpoint === 'resources/update' && method === 'POST') { const resource = state.resources.find(r => r.id === String(body.resource_id)); if (!resource) throw fail('文件不存在', 404); Object.assign(resource, { name: String(body.name || resource.name), usage_scenario: String(body.usage_scenario || ''), updated_at: now() }); store.save(); return ok({ resource }); }
    if (endpoint === 'resources/download' && method === 'GET') {
      const resource = state.resources.find(r => r.download_ticket === query.get('ticket')); if (!resource) throw fail('文件凭据无效', 404);
      const bytes = await readFile(secureFile(store, resource.storage_name)); res.setHeader('content-type', resource.mime_type || 'application/octet-stream'); res.setHeader('content-length', bytes.length); res.setHeader('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(resource.file_name)}`); return res.end(bytes);
    }
    if (endpoint === 'tasks/preview' && method === 'POST') {
      const planned = planTask(body);
      return ok({ schedule: planned.schedule, scheduled_at: planned.scheduledAt, next_run_at: planned.scheduledAt }, '已计算下一次发送时间');
    }
    if (endpoint === 'tasks' && method === 'GET') return ok({ tasks: state.tasks.map(ensureTaskSchedule) });
    if (endpoint === 'tasks/create' && method === 'POST') {
      const platform = supportedPlatform(body.platform); const agentId = Number(body.agent_id); if (!state.agents.some(a => a.id === agentId && a.supported_platforms.includes(platform))) throw fail('任务Agent不存在');
      const rawTargets = list(body.targets); if (rawTargets.length > 200) throw fail('最多填写200个目标会话');
      if (rawTargets.some(target => target.length > 120)) throw fail('每个目标会话名称最多120个字符');
      const targets = [...new Set(rawTargets)]; if (!targets.length) throw fail('至少填写一个目标会话');
      const contents = (Array.isArray(body.contents) ? body.contents : []).map(content => {
        if (content.kind === 'text') { if (!String(content.text || '').trim()) throw fail('任务文字不能为空'); return { id: String(content.id || randomUUID()), kind: 'text', text: String(content.text) }; }
        const resource = state.resources.find(r => r.id === String(content.resource_id || content.id)); if (!resource) throw fail('任务附件不存在，请重新选择本机已上传资料');
        return { ...resource, id: String(content.id || randomUUID()), resource_id: resource.id };
      });
      if (!contents.length) throw fail('至少添加一条任务内容');
      const planned = planTask(body);
      const task = { id: randomUUID(), name: String(body.name || '本地任务').slice(0, 160), platform, agent_id: agentId, scheduled_at: planned.scheduledAt, next_run_at: planned.scheduledAt, schedule: planned.schedule, time_zone_identifier: planned.schedule.timeZone, targets, contents, content_summary: String(body.content_summary || ''), daily_limit: Math.max(1, Math.min(500, Number(body.daily_limit) || 20)), next_target_index: 0, next_content_index: 0, completed_target_count: 0, success_count: 0, failure_count: 0, execution_history: [], last_execution_status: '', status: 'scheduled', last_execution_message: '', created_at: now(), updated_at: now() };
      state.tasks.push(task);
      try { store.save(); } catch (error) { state.tasks = state.tasks.filter(item => item.id !== task.id); throw error; }
      return ok({ task }, '任务已保存在本机，按所设时间由桌面端执行');
    }
    if (endpoint === 'tasks/claim' && method === 'POST') {
      const current = now(); state.tasks.forEach(ensureTaskSchedule);
      const active = state.tasks.some(t => t.status === 'running'); const task = active ? null : state.tasks.find(t => taskIsDue(t, current));
      if (task) { task.status = 'running'; task.execution_id = randomUUID(); task.claimed_at = current; task.updated_at = current; task.next_run_at = task.scheduled_at; store.save(); }
      return ok({ task, next_poll_after_ms: 30000, server_time: current, next_due_at: nextTaskDueAt(state.tasks, current) });
    }
    if (endpoint.startsWith('tasks/') && method === 'POST') {
      const task = state.tasks.find(t => t.id === String(body.task_id)); if (!task) throw fail('任务不存在', 404);
      ensureTaskSchedule(task);
      const action = endpoint.slice(6);
      if (action === 'delete') state.tasks = state.tasks.filter(t => t.id !== task.id);
      else if (action === 'pause') task.status = 'paused';
      else if (['resume', 'retry'].includes(action)) task.status = 'scheduled';
      else if (['progress', 'complete'].includes(action)) {
        if (body.execution_id && task.execution_id !== body.execution_id) throw fail('任务执行批次已失效', 409);
        for (const key of ['next_target_index', 'next_content_index', 'completed_target_count', 'last_execution_message', 'last_error', 'last_executed_at', 'daily_sent_count', 'next_run_at']) if (body[key] !== undefined) task[key] = body[key];
        if (typeof body.message === 'string') task.last_execution_message = body.message;
        if (Number(body.success_delta) > 0) task.success_count += Number(body.success_delta);
        if (Number(body.failure_delta) > 0) task.failure_count += Number(body.failure_delta);
        if (action === 'complete') {
          const terminalStatus = body.status === 'failed' || body.success === false ? 'failed' : 'completed';
          Object.assign(task, finishTaskBatch(task, { status: terminalStatus, executionId: body.execution_id || task.execution_id, message: body.message || task.last_execution_message, completedAt: now() }));
        }
        else if (['running', 'waitingForPlatform', 'paused', 'failed'].includes(body.status)) task.status = body.status;
      } else throw fail('不支持的任务操作', 404);
      task.updated_at = now(); store.save(); return ok({ task });
    }
    if (endpoint === 'reply/responses' && method === 'POST') {
      const platform = supportedPlatform(query.get('platform') || body.platform || 'wechat'); const agent = store.selectedAgent(platform); if (!agent) throw fail('请先选择平台Agent');
      const config = platform==='wechat' ? receptionModelConfig(state) : state.config;
      const provider = config.providers.find(item => item.id === config.selectedProviderId);
      // The CPU Inkling on 2HONG needs longer to read WeChat screenshots.
      const localInklingCpu = platform === 'wechat' && config.modelPool?.enabled !== true
        && provider?.supportsVision === true && ['inkling-2-mini-iq3-xxs','inkling-2-mini-ud-q4-k-m'].includes(provider.model)
        && provider.baseUrl === 'http://127.0.0.1:18080/v1';
      const handler = replyHandler || (await import('./model-adapter.mjs')).handleReply;
      if (body.local_context?.navigation_only === true) {
        const {extractUnreadCandidates}=await import('./model-adapter.mjs');
        const recognition=await recognitionService.read();
        const explicit=[...(recognition?.chats||[]),...(state.receptionChatTypes||[])],titles=new Set(explicit.map(x=>String(x.title).normalize('NFKC').replace(/\s*\(\d+\)$/u,'').trim()));
        const known=[...state.requests.filter(r=>r.platform==='wechat'&&['private','group'].includes(r.message_context?.conversation_type)&&!titles.has(String(r.conversation_title).normalize('NFKC').replace(/\s*\(\d+\)$/u,'').trim())).map(r=>({title:r.conversation_title,type:r.message_context.conversation_type})),...explicit];
        const local = platform === 'wechat' ? await layaNavigation({ observation: body.local_context.navigation_observation,
          rule: state.rules.find(r=>r.platform===platform), known, laya, preferFirst: true, signal: req.localAbortSignal }) : null;
        if (local) return { local_navigation: local };
        if (!provider) throw fail('本地证据不足，请配置视觉模型以核对会话。', 503);
        return {local_navigation:await extractUnreadCandidates({requestBody:body,rule:state.rules.find(r=>r.platform===platform),known,config,signal:AbortSignal.any([AbortSignal.timeout(localInklingCpu ? 175_000 : 8500),req.localAbortSignal])})};
      }
      if (!provider) throw fail('请先配置模型API', 503);
      if (body.local_context?.observation_only === true) {
        const { extractKnowledgeQuery } = await import('./model-adapter.mjs');
        const observation=await extractKnowledgeQuery({ requestBody: body, rule: state.rules.find(r => r.platform === platform), config, signal: AbortSignal.any([AbortSignal.timeout(localInklingCpu ? 175_000 : body.local_context.sync_visible_messages ? 60_000 : 15_000), req.localAbortSignal]) });
        let sync;
        if(platform==='wechat'&&body.local_context.sync_visible_messages===true&&observation?.visible_messages?.length){
          const {ingestVisibleMessages}=await import('./visible-messages.mjs');
          sync=ingestVisibleMessages(store,{sourceRecord:{id:randomUUID(),platform,occurred_at:now(),conversation_title:observation.conversation,conversation_external_id:String(query.get('conversation_external_id')||''),account_label:(state.rules.find(rule=>rule.platform===platform)?.self_names||[]).join('、').slice(0,300),message_context:messageContext(observation.message_context)},messages:observation.visible_messages,snapshotId:body.local_context.visible_snapshot_id,deferMessageHistory:true});
        }
        if (sync) inboxService.scheduleCleanup();
        return {local_observation:observation,...(sync?{local_visible_sync:sync}:{})};
      }
      const title = String(query.get('conversation_title') || body.conversation_title || '');
      body.local_context = { ...(body.local_context || {}), conversation_title: title, conversation_external_id: String(query.get('conversation_external_id') || body.conversation_external_id || ''), conversation_type: String(query.get('conversation_type') || body.conversation_type || '') };
      const snapshotId = body.local_context.visible_snapshot_id;
      if (platform === 'wechat' && body.local_context.sync_visible_messages === true && typeof snapshotId === 'string'
        && Object.values(state.visibleSnapshots || {}).some(snapshot => snapshot?.snapshotId === snapshotId)) {
        body.local_context.sync_visible_messages = false;
      }
      // Select evidence from the observed question inside the adapter; never search base64 or fill misses with arbitrary documents.
      const knowledge = [];
      const started = Date.now(); const record = { id: randomUUID(), platform, occurred_at: now(), decision: '', latency_ms: 0 };
      const previewId = String(req.headers['x-yijian-client-request-id'] || '');
      const preview = platform === 'wechat' && /^yj_[a-f0-9-]{36}$/i.test(previewId) ? { text: '' } : null;
      if (preview) replyPreviews.set(previewId, preview);
      try {
        const result = await handler({ lastGroupReceipt: name=>(function lastSent(state,platform,title,externalID){
  const key=t=>String(t||'').normalize('NFKC').replace(/\s+/gu,'').replace(/\(\d+\)$/u,'')
  const sent=new Set(state.executions.slice(-500).filter(e=>['sent','success','reply_sent'].includes(String(e.status||e.outcome||e.result||e.execution_status).toLowerCase())).map(e=>e.request_id))
  return state.requests.slice(-500).findLast(r=>r.platform===platform && sent.has(r.model_request_id) && key(r.conversation_title)===key(title) && (!r.conversation_external_id || !externalID || r.conversation_external_id===externalID))
})(state,platform,name,body.local_context?.conversation_external_id), requestBody: body, platform, agent: { ...agent, reply_policy: replyPolicy({ ...agent.reply_policy, company_name: agent.reply_policy?.company_name || state.profile.company_name }), operation_instructions: (await getTeachingService()).instructions(agent.id) }, rule: {...state.rules.find(r => r.platform === platform),...(platform==='wechat'?{known_chat_types:state.receptionChatTypes||[]}: {})}, knowledge,
          retrieveKnowledge: (query, conversation) => store.searchKnowledge(agent.id, query, 4, { customerContext: conversation }),
          recommendLighting: (plan, conversation) => findLighting(agent.id, plan, conversation),
          onPreview: preview ? text => { preview.text = text; } : undefined,
          onObservation: async observation => {
            if(platform!=='wechat'||body.local_context?.sync_visible_messages!==true)return;
            const {ingestVisibleMessages}=await import('./visible-messages.mjs');
            const sourceRecord={...record,conversation_title:observation.conversation,conversation_external_id:body.local_context.conversation_external_id||'',account_label:(state.rules.find(rule=>rule.platform===platform)?.self_names||[]).join('、').slice(0,300),message_context:messageContext(observation.message_context)};
            const sync=ingestVisibleMessages(store,{sourceRecord,messages:observation.visible_messages,snapshotId:body.local_context.visible_snapshot_id,pendingIncoming:observation.observed_incoming||observation.query||'',deferMessageHistory:true});
            if(sync.incomingIds.length)record.visible_incoming_ids=sync.incomingIds;
            if(sync.ids.length)record.history_order_at=sync.observedAt+(sync.ids.length+1)/1000;
            record.visible_sync={inserted:sync.inserted,reused:sync.reused};
          },
          resources: state.resources.filter(r => r.agent_id === agent.id && r.purpose === 'agent'), memories: state.memories.filter(m => m.platform === platform && (!title || m.conversation_title === title)), config, signal: AbortSignal.any([AbortSignal.timeout(localInklingCpu ? 285_000 : 180_000), req.localAbortSignal]) });
        record.decision = responseDecision(result); record.latency_ms = Date.now() - started;
        record.model_request_id = result.local_decision?.request_id || '';
        record.conversation_title = title || String(result.local_decision?.conversation || '').slice(0, 300); record.conversation_external_id = body.local_context.conversation_external_id;
        record.incoming_summary = String(result.local_decision?.incoming_summary || '').slice(0, 8000);
        record.message_context = messageContext(result.local_decision?.message_context);
        record.account_label = (state.rules.find(rule => rule.platform === platform)?.self_names || []).join('、').slice(0, 300);
        record.retrieval_query = result.local_retrieval?.query || '';
        record.knowledge_sources = result.local_retrieval?.sources || [];
        record.timing = result.local_timing || {};
        record.grounding = result.local_grounding || {};
        record.draft_text = (result.local_decision?.contents || []).filter(item => item.type === 'text').map(item => item.text).join('\n').slice(0, 8000);
        state.requests.push(record);
        store.save({ deferMessageHistory: true });
        inboxService.scheduleCleanup();
        return result;
      } catch (error) { record.error = String(error.message || '模型请求失败').slice(0, 2000); record.error_code = error.code || ''; record.status_code = error.statusCode || 502; record.latency_ms = Date.now() - started; state.requests.push(record); store.save({ deferMessageHistory: true }); throw error; }
      finally { if (preview && replyPreviews.get(previewId) === preview) replyPreviews.delete(previewId); }
    }
    if (endpoint === 'reply/execution-result' && method === 'POST') { state.executions.push({ ...body, recorded_at: now(), local_record_id: randomUUID() }); store.save({ deferMessageHistory: true }); return ok({}, '本地执行回执已记录'); }
    if (endpoint === 'reports' && method === 'GET') return ok({ report: store.report() });
    if (endpoint.startsWith('debug/') && method === 'POST') { state.debugEvents.push({ event: endpoint, occurred_at: now(), bytes: Number(req.headers['content-length'] || 0) }); state.debugEvents = state.debugEvents.slice(-200); store.save(); return ok({}, '仅记录本地诊断事件元数据，未上传截图'); }
    if (endpoint === 'commercial' && method === 'GET') return ok({ commercial: { balance: 0, recharge_balance: 0, gift_balance: 0, remaining_points: 0, purchased_points: 0, bonus_points: 0, membership_status: 'inactive', membership_expire_at: 0, membership_expire_at_text: '独立本地版不使用官方套餐', membership_is_long_term: false, plan_name: '本机/自有API', recharge_amounts: [], ledger: [], ledger_total: 0, ledger_page: 1, ledger_page_size: 20, ledger_page_count: 0 } });
    if (endpoint === 'plans') return ok({ plans: [] }, '本地版没有官方付费套餐，模型费用由你所选API决定');
    if (endpoint === 'opportunities/feature') return ok({ enabled: false }, '本地版暂未实现自动商机识别');
    if (endpoint.startsWith('archive/') || endpoint.startsWith('imports/') || endpoint.startsWith('opportunities/') || endpoint.includes('orders/') || ['contact-config', 'legal-article'].includes(endpoint)) throw fail('此功能依赖尚未实现的服务，本地版不提供；没有调用官方服务', 501, 'LOCAL_UNSUPPORTED');
    throw fail('本地版尚未实现此接口', 501, 'LOCAL_UNSUPPORTED');
  }
  const server = http.createServer(async (req, res) => {
    const requestAbort = new AbortController();
    req.localAbortSignal = requestAbort.signal;
    req.once('aborted', () => requestAbort.abort());
    res.once('close', () => { if (!res.writableEnded) requestAbort.abort(); });
    res.setHeader('cache-control', 'no-store'); res.setHeader('x-content-type-options', 'nosniff'); res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('content-security-policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'");
    try {
      if (!['127.0.0.1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) throw fail('只接受本机连接', 403);
      const listeningPort=server.address()?.port||port;
      if (![`${HOST}:${PORT}`, `localhost:${PORT}`,`${HOST}:${listeningPort}`,`localhost:${listeningPort}`].includes(String(req.headers.host || ''))) throw fail('主机地址无效', 403);
      const origin = req.headers.origin;
      if (origin && ![`http://${HOST}:${PORT}`, `http://localhost:${PORT}`,`http://${HOST}:${listeningPort}`,`http://localhost:${listeningPort}`].includes(origin)) throw fail('拒绝非本机来源请求', 403, 'LOCAL_ORIGIN_REJECTED');
      if (origin) res.setHeader('access-control-allow-origin', origin);
      if (req.method === 'OPTIONS') { res.setHeader('access-control-allow-methods', 'GET,POST,PUT,DELETE,OPTIONS'); res.setHeader('access-control-allow-headers', 'Authorization,Content-Type'); res.writeHead(204); return res.end(); }
      if (req.url.includes('..') || /%2e|%5c/i.test(req.url)) throw fail('请求路径无效', 400);
      const url = new URL(req.url, `http://${HOST}:${PORT}`);
      const result = await route(req, res, url);
      if (!res.writableEnded) { res.setHeader('content-type', 'application/json; charset=utf-8'); res.end(JSON.stringify(result)); }
    } catch (error) {
      if (!res.headersSent) { res.statusCode = Number(error.statusCode) || 500; res.setHeader('content-type', 'application/json; charset=utf-8'); }
      if (!res.writableEnded) res.end(JSON.stringify({ status: false, msg: error.statusCode ? error.message : '本地服务发生错误，请查看本地日志', code: error.code || 'LOCAL_ERROR' }));
      if (!error.statusCode) console.error(`[local-error] ${error.name || 'Error'}`);
    }
  });
  server.requestTimeout = 210000;
  server.once('listening', () => {
    if (path.resolve(dataDirectory) === path.join(rootDirectory, 'data') && laya.status().installed) void laya.start().catch(() => {});
  });
  server.once('close', () => {
    salesOrders.close();
    inboxService.flushCleanup();
    store.flushMessageHistory();
    laya.stop();
  });
  return { server, store, laya, listen: () => new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, HOST, () => { server.off('error', reject); resolve(server); }); }) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const app = createLocalServer();
  await app.listen();
  console.log(`YiJian Local listening at http://${HOST}:${PORT}; data=${app.store.dataDirectory}`);
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => app.server.close(() => process.exit(0)));
}
