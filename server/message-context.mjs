const text = value => String(value ?? '').replace(/\u0000/g, '').trim().slice(0, 200);
export function messageContext(value) {
  if (value === undefined || value === null) return { conversation_type: 'unknown', sender_names: [], mentioned_names: [] };
  if (typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !['conversation_type', 'sender_names', 'mentioned_names'].includes(key))) throw new Error('消息归属字段无效。');
  const kind = value.conversation_type ?? 'unknown';
  if (!['private', 'group', 'unknown'].includes(kind)) throw new Error('消息会话类型无效。');
  const names = key => {
    if (value[key] === undefined) return [];
    if (!Array.isArray(value[key]) || value[key].length > 20 || value[key].some(item => typeof item !== 'string')) throw new Error('消息成员信息无效。');
    return [...new Set(value[key].map(text).filter(Boolean))];
  };
  return { conversation_type: kind, sender_names: names('sender_names'), mentioned_names: names('mentioned_names') };
}
