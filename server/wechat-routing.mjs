const normalize = value => String(value || '').normalize('NFKC').trim().replace(/\s+/gu, ' ').replace(/\s*\(\d+\)$/u, '');
export function isKnownGroup(title, known = []) { return known.some(row => normalize(row.title) === normalize(title) && row.type === 'group'); }
export function validRowRect(rect) { return rect && ['x','y','width','height'].every(k=>Number.isFinite(rect[k])) && rect.x>=0 && rect.y>=0 && rect.width>=.1 && rect.height>=.015 && rect.height<=.35 && rect.x+rect.width<=1.001 && rect.y+rect.height<=1.001; }
export function hasSelfMention(text, names = [], allowBadge = false) {
  const value = String(text || '').normalize('NFKC');
  return allowBadge && /有人\s*@\s*我|\[?mentioned you\]?/iu.test(value) || names.some(name => {
    const escaped = normalize(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return escaped && new RegExp('@\\s*' + escaped + '(?=$|[\\s:：,，。!！?？])', 'u').test(value);
  });
}
export function eligibleUnread(rows, rule = {}, known = []) {
  const names = [...(rule.self_names || []), ...(rule.group_self_names || [])];
  const system = ['微信团队', '文件传输助手', '服务通知', '订阅号消息', '微信支付'];
  const seen = new Set();
  return rows.filter(row => {
    if (!row || row.unread !== true || row.title_complete !== true || typeof row.title !== 'string' || !row.title.trim() || row.title.length > 120 || /\.\.\.|…/.test(row.title)) return false;
    const title = normalize(row.title);
    if (system.includes(title) || (rule.deny_titles || []).some(x => normalize(x) === title) || seen.has(title)) return false;
    if (rule.reply_mode !== 'all' && !(rule.allow_titles || []).some(x => normalize(x) === title)) return false;
    const historyKinds = new Set(known.filter(x => normalize(x.title) === title).map(x => x.type));
    if (historyKinds.size > 1) return false;
    const type = historyKinds.size ? [...historyKinds][0] : /[（(]\d+[）)]\s*$/u.test(row.title) ? 'group' : row.chat_type;
    if (type === 'private' && row.chat_type === 'private') { seen.add(title); return true; }
    if (type !== 'group' || row.chat_type !== 'group' || rule.group_reply_enabled !== true || row.mentioned_self !== true || !hasSelfMention(row.mention_text, names, true)) return false;
    seen.add(title); return true;
  }).map(row => ({ title: row.title.trim(), chat_type: row.chat_type, unread: true, mentioned_self: row.mentioned_self === true, ...(validRowRect(row.rect)?{rect:row.rect}:{}) }));
}
