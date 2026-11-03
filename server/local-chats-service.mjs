import { randomUUID } from 'node:crypto';

const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const text = (value, max) => typeof value === 'string' && value.trim() && value.length <= max ? value.trim() : (() => { throw fail('请填写有效内容，最多 ' + max + ' 字。'); })();
export function createLocalChatsService({ store, generate }) {
  const { state } = store, running = new Map();
  state.localChats ||= [];
  const save = change => { const before = structuredClone(state.localChats); try { const result = change(); store.save(); return result; } catch (error) { state.localChats = before; throw error; } };
  const summary = ({ messages, ...chat }) => ({ ...chat, count: messages.length, preview: messages.at(-1)?.text.slice(0, 100) || '' });
  const find = id => { const chat = state.localChats.find(row => row.id === id); if (!chat) throw fail('本地对话不存在。', 404); return chat; };
  const available = chat => { if (running.has(chat.id)) throw fail('回复正在生成，请先停止再修改。', 409); };
  const changed = chat => { chat.revision++; chat.updatedAt = Date.now(); };
  return { async handle({ pathname, method, body = {}, signal }) {
    if (pathname === '/local/chats') {
      if (method === 'GET') return { chats: [...state.localChats].sort((a,b) => b.updatedAt - a.updatedAt).map(summary) };
      if (method === 'POST') return save(() => { const now = Date.now(), chat = { id: randomUUID(), title: body.title ? text(body.title, 120) : '新的对话', customTitle: Boolean(body.title), revision: 1, createdAt: now, updatedAt: now, messages: [] }; state.localChats.push(chat); return { chat }; });
      throw fail('不支持此操作。', 405);
    }
    const match = pathname.match(/^\/local\/chats\/([a-f0-9-]{36})(?:\/(messages|generate|cancel)(?:\/([a-f0-9-]{36}))?)?$/);
    if (!match) throw fail('对话地址无效。', 404);
    const chat = find(match[1]), action = match[2], messageId = match[3];
    if (method === 'GET' && !action) return { chat: { ...chat, generating: running.has(chat.id) } };
    if (method === 'POST' && action === 'cancel') { running.get(chat.id)?.abort(); return { cancelled: true }; }
    if (method === 'DELETE' && !action) { if (body.revision !== chat.revision) throw fail('对话已有更新，请重新确认删除。', 409); running.get(chat.id)?.abort(); return save(() => { state.localChats = state.localChats.filter(row => row.id !== chat.id); return { deleted: true }; }); }
    if (method === 'PUT' && !action) { available(chat); if (body.revision !== chat.revision) throw fail('对话已有更新，请刷新后再修改。', 409); return save(() => { chat.title = text(body.title, 120); chat.customTitle = true; changed(chat); return { chat }; }); }
    if (method === 'POST' && action === 'messages' && !messageId) {
      available(chat); const content = text(body.text, 16000); if (!['user', 'assistant'].includes(body.role || 'user')) throw fail('消息角色无效。');
      return save(() => { const message = { id: randomUUID(), role: body.role || 'user', text: content, createdAt: Date.now(), manuallyEdited: body.role === 'assistant' }; chat.messages.push(message); if (!chat.customTitle && chat.messages.length === 1) chat.title = content.slice(0, 28); changed(chat); return { chat, message }; });
    }
    if (messageId && action === 'messages') {
      available(chat); const message = chat.messages.find(item => item.id === messageId); if (!message) throw fail('消息不存在。', 404);
      if (body.revision !== chat.revision) throw fail('对话已有更新，请刷新后再修改。', 409);
      if (method === 'PUT') return save(() => { message.text = text(body.text, 16000); message.manuallyEdited = true; message.editedAt = Date.now(); if (message.role === 'user') chat.messages.filter(item => item.replyTo === message.id).forEach(item => { item.stale = true; }); changed(chat); return { chat }; });
      if (method === 'DELETE') return save(() => { chat.messages = chat.messages.filter(item => item.id !== messageId); changed(chat); return { chat }; });
    }
    if (method === 'POST' && action === 'generate') {
      available(chat); const message = chat.messages.find(item => item.id === body.messageId && item.role === 'user'); if (!message) throw fail('请先保存要回复的问题。');
      const existing = chat.messages.find(item => item.replyTo === message.id && item.role === 'assistant' && !item.stale); if (existing) return { chat };
      const controller = new AbortController(); running.set(chat.id, controller);
      try {
        const until = chat.messages.findIndex(item => item.id === message.id), messages = chat.messages.slice(0, until + 1).filter(item => !item.stale).slice(-40);
        const response = await generate(messages, AbortSignal.any([controller.signal, ...(signal ? [signal] : [])]));
        if (controller.signal.aborted || !state.localChats.some(row => row.id === chat.id)) throw fail('回复已停止。', 409);
        return save(() => { const live = find(chat.id); live.messages.push({ id: randomUUID(), role: 'assistant', text: text(response.text, 32000), model: response.model || '', replyTo: message.id, replyToText: message.text.slice(0, 1000), createdAt: Date.now() }); changed(live); return { chat: live }; });
      } finally { running.delete(chat.id); }
    }
    throw fail('不支持此对话操作。', 405);
  } };
}
