import { randomUUID } from 'node:crypto';
import { inferwayGuest } from './chat-local-research.mjs';
import { chatClock } from './chat-daily-tools.mjs';

const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const text = (value, max) => typeof value === 'string' && value.trim() && value.length <= max ? value.trim() : (() => { throw fail('请填写有效内容，最多 ' + max + ' 字。'); })();
function chatScope(value = 'assistant') {
  if (!['assistant', 'reception'].includes(value)) throw fail('对话归属无效。');
  return value;
}
function chatMode(value = 'chat') {
  if (!['chat', 'search', 'research'].includes(value)) throw fail('对话模式无效。');
  return value;
}
export function createLocalChatsService({ store, generate, references }) {
  const { state } = store, running = new Map();
  state.localChats ||= [];
  const save = change => { const before = structuredClone(state.localChats); try { const result = change(); store.save(); return result; } catch (error) { state.localChats = before; throw error; } };
  const summary = ({ messages, ...chat }) => ({ ...chat, count: messages.length, preview: messages.at(-1)?.text.slice(0, 100) || '' });
  const inScope = (row, scope) => (row.scope ?? 'assistant') === scope;
  const find = (id, scope) => { const chat = state.localChats.find(row => row.id === id && inScope(row, scope)); if (!chat) throw fail('本地对话不存在。', 404); return chat; };
  const available = chat => { if (running.has(chat.id)) throw fail('回复正在生成，请先停止再修改。', 409); };
  const changed = chat => { chat.revision++; chat.updatedAt = Date.now(); };
  return { async handle({ pathname, method, body = {}, signal, query }) {
    if (pathname === '/local/chats/reception-title') {
      if (method === 'GET') return { title: state.receptionMainTitle || '主对话' };
      if (method !== 'PUT') throw fail('不支持此操作。', 405);
      const title = text(body.title, 120);
      const previous = state.receptionMainTitle;
      state.receptionMainTitle = title;
      try { store.save(); }
      catch (error) {
        if (previous === undefined) delete state.receptionMainTitle;
        else state.receptionMainTitle = previous;
        throw error;
      }
      return { title };
    }
    const scope = chatScope(query?.get('scope') ?? undefined);
    if (pathname === '/local/chats') {
      if (method === 'GET') {
        const keywords = (query?.get('q') || '').trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
        const chats = state.localChats.filter(chat => inScope(chat, scope) && keywords.every(word =>
          chat.title.toLocaleLowerCase().includes(word) || chat.messages.some(message => message.text.toLocaleLowerCase().includes(word))));
        const sortTime = scope === 'reception' ? row => row.createdAt ?? row.updatedAt : row => row.updatedAt;
        if (scope === 'reception') chats.reverse();
        return { chats: chats.sort((a, b) => sortTime(b) - sortTime(a)).map(summary) };
      }
      if (method === 'POST') return save(() => {
        const now = Date.now();
        const title = body.title ? text(body.title, 120)
          : scope === 'reception' ? chatClock('Asia/Shanghai', new Date(now)).date : '新的对话';
        const chat = { id: randomUUID(), scope, title, customTitle: Boolean(body.title) || scope === 'reception',
          revision: 1, createdAt: now, updatedAt: now, messages: [] };
        state.localChats.push(chat);
        return { chat };
      });
      throw fail('不支持此操作。', 405);
    }
    const match = pathname.match(/^\/local\/chats\/([a-f0-9-]{36})(?:\/(messages|generate|cancel|progress)(?:\/([a-f0-9-]{36}))?)?$/);
    if (!match) throw fail('对话地址无效。', 404);
    const chat = find(match[1], scope), action = match[2], messageId = match[3];
    if (method === 'GET' && !action) return { chat: { ...chat, generating: running.has(chat.id) } };
    if (method === 'GET' && action === 'progress' && !messageId) return { progress: running.get(chat.id)?.progress || null };
    if (method === 'POST' && action === 'cancel') {
      const job = running.get(chat.id);
      if (!job || (body.messageId && body.messageId !== job.progress.messageId)) return { cancelled: false };
      job.controller.abort();
      return { cancelled: true };
    }
    if (method === 'DELETE' && !action) { if (body.revision !== chat.revision) throw fail('对话已有更新，请重新确认删除。', 409); running.get(chat.id)?.controller.abort(); return save(() => { state.localChats = state.localChats.filter(row => row.id !== chat.id); return { deleted: true }; }); }
    if (method === 'PUT' && !action) {
      available(chat);
      if (body.revision !== chat.revision) throw fail('对话已有更新，请刷新后再修改。', 409);
      return save(() => {
        if (Object.hasOwn(body, 'scope')) chat.scope = chatScope(body.scope);
        if (Object.hasOwn(body, 'title')) { chat.title = text(body.title, 120); chat.customTitle = true; }
        if (typeof body.pinned === 'boolean') chat.pinned = body.pinned;
        if (typeof body.archived === 'boolean') chat.archived = body.archived;
        changed(chat);
        return { chat };
      });
    }
    if (method === 'POST' && action === 'messages' && !messageId) {
      available(chat); const content = text(body.text, 16000); if (!['user', 'assistant'].includes(body.role || 'user')) throw fail('消息角色无效。');
      const mode = chatMode(body.mode);
      if (mode !== 'chat' && (body.attachmentIds?.length || body.role === 'assistant')) throw fail('联网模式只发送本轮提问。请移除附件或改用普通对话。');
      const attachments = body.attachmentIds?.length ? references(body.attachmentIds) : [];
      if (body.providerId && body.providerId !== inferwayGuest.id && !state.config.providers.some(provider => provider.id === body.providerId)) throw fail('所选模型连接已移除，请重新选择。');
      return save(() => { if (body.providerId) chat.providerId = body.providerId; const message = { id: randomUUID(), ...(attachments.length ? { attachments } : {}), ...(mode !== 'chat' ? { mode } : {}), role: body.role || 'user', text: content, createdAt: Date.now(), manuallyEdited: body.role === 'assistant' }; chat.messages.push(message); if (!chat.customTitle && chat.messages.length === 1) chat.title = content.slice(0, 28); changed(chat); return { chat, message }; });
    }
    if (messageId && action === 'messages') {
      available(chat); const message = chat.messages.find(item => item.id === messageId); if (!message) throw fail('消息不存在。', 404);
      if (body.revision !== chat.revision) throw fail('对话已有更新，请刷新后再修改。', 409);
      if (method === 'PUT') return save(() => {
        if (Object.hasOwn(body, 'feedback')) {
          if (message.role !== 'assistant' || ![null, 'helpful', 'unhelpful'].includes(body.feedback)) throw fail('回复评价无效。');
          message.feedback = body.feedback;
        } else {
          message.text = text(body.text, 16000);
          message.manuallyEdited = true;
          message.editedAt = Date.now();
          delete message.sources;
          delete message.knowledgeSources;
          delete message.productGalleries;
          delete message.artifact;
          if (message.role === 'user') delete message.mode;
          if (message.role === 'user') chat.messages.filter(item => item.replyTo === message.id).forEach(item => { item.stale = true; });
        }
        changed(chat);
        return { chat };
      });
      if (method === 'DELETE') return save(() => { chat.messages = chat.messages.filter(item => item.id !== messageId); changed(chat); return { chat }; });
    }
    if (method === 'POST' && action === 'generate') {
      available(chat); const message = chat.messages.find(item => item.id === body.messageId && item.role === 'user'); if (!message) throw fail('请先保存要回复的问题。');
      const mode = chatMode(body.mode ?? message.mode);
      if (mode !== 'chat' && message.attachments?.length) throw fail('联网模式只发送本轮提问。请移除附件或改用普通对话。');
      const existing = chat.messages.find(item => item.replyTo === message.id && item.role === 'assistant' && !item.stale);
      const modeChanged = Boolean(existing && (message.mode || 'chat') !== mode);
      if (existing && !modeChanged && body.regenerate !== true) return { chat };
      const controller = new AbortController();
      const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
      const progress = { messageId: message.id, startedAt: Date.now(), phase: 'preparing', text: '', mode };
      running.set(chat.id, { controller, progress });
      try {
        const until = chat.messages.findIndex(item => item.id === message.id), messages = chat.messages.slice(0, until + 1).filter(item => !item.stale).slice(-40);
        let modelStartedAt = progress.startedAt, firstTextAt;
        const response = await generate(messages, combined, body.providerId || chat.providerId, {
          onRequest() { modelStartedAt = Date.now(); progress.phase = 'waiting'; },
          onPhase(value) { progress.phase = value; },
          onMode(value) { progress.mode = value; },
          onSources(value) { progress.mixed = value; },
          onText(value) {
            progress.text = value.slice(0, 32000);
            progress.phase = value ? 'writing' : 'waiting';
            if (value) firstTextAt ??= Date.now();
          },
        }, mode, body.timeZone);
        if (combined.aborted || !state.localChats.some(row => row.id === chat.id)) throw fail('回复已停止。', 409);
        return save(() => {
          const live = find(chat.id, scope), finishedAt = Date.now();
          if (body.providerId) live.providerId = body.providerId;
          if (mode === 'chat') delete message.mode;
          else message.mode = mode;
          const answerMode = response.mode || mode;
          const reply = { id: randomUUID(), role: 'assistant', text: text(response.text, 32000), model: response.model || '', replyTo: message.id,
            ...(answerMode !== 'chat' ? { mode: answerMode, sources: response.sources } : {}),
            ...(response.productGalleries ? { productGalleries: response.productGalleries } : {}),
            ...(response.knowledgeSources ? { knowledgeSources: response.knowledgeSources } : {}),
            ...(response.artifact ? { artifact: response.artifact } : {}),
            replyToText: message.text.slice(0, 1000), createdAt: finishedAt, generation: {
              totalMs: finishedAt - progress.startedAt, preparationMs: modelStartedAt - progress.startedAt,
              ...(firstTextAt ? { firstTextMs: firstTextAt - modelStartedAt } : {}),
            } };
          const previous = live.messages.findLastIndex(item => item.role === 'assistant' && item.replyTo === message.id);
          if (previous >= 0 && (modeChanged || body.regenerate === true || until < live.messages.length - 2)) live.messages.splice(previous, 1, reply);
          else if (until < live.messages.length - 1 && previous < 0) live.messages.splice(until + 1, 0, reply);
          else live.messages.push(reply);
          changed(live);
          return { chat: live };
        });
      } catch (error) {
        if (combined.aborted) throw fail('回复已停止。', 409);
        throw error;
      } finally { running.delete(chat.id); }
    }
    throw fail('不支持此对话操作。', 405);
  } };
}
