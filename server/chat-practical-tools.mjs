import { createHash, randomInt, randomUUID } from 'node:crypto';

const disposeFormatting = value => value.trim().replace(/^\x60{3,}(?:[a-z]+)?\s*\r?\n([\s\S]*?)\r?\n\x60{3,}$/iu, '$1');
function outputBlock(value, language = 'text') {
  const longest = Math.max(2, ...(value.match(/\x60+/gu) || []).map(part => part.length));
  const fence = '\x60'.repeat(longest + 1);
  return fence + language + '\n' + value + '\n' + fence;
}

export function practicalReply(text) {
  const question = text.trim().replace(/^(?:(?:请问|麻烦|帮我|请)\s*)+/u, '');
  const uuid = /^(?:生成|创建)\s*(?:(\d{1,3})\s*个?\s*)?UUID(?:\s*v4)?[。！!]?$/iu.exec(question);
  if (uuid) {
    const count = Number(uuid[1] || 1);
    if (count < 1 || count > 20) return '每次可以生成 1 到 20 个 UUID。';
    return '已生成 ' + count + ' 个 UUID v4。\n\n' + outputBlock(Array.from({ length: count }, randomUUID).join('\n'));
  }
  const draw = /^(?:从|在)\s*([+-]?\d{1,12})\s*(?:到|至|[-～~])\s*([+-]?\d{1,12})\s*(?:之间)?\s*(?:随机|抽|选|取)(?:抽|选|取|生成)?(?:一个|1\s*个)?\s*(?:整数|数|数字)[。！!]?$/u.exec(question);
  if (draw) {
    const start = Number(draw[1]), end = Number(draw[2]);
    if (end < start) return '请把较小的数写在前面。';
    return '随机结果是 **' + randomInt(start, end + 1) + '**。';
  }
  const entry = /^(格式化\s*JSON|JSON\s*格式化|统计字数|数一下字数|字数统计|按行去重|去重(?:排序)?|按行排序|随机抽选|随机选一个|计算\s*SHA-?256|SHA-?256|Base64\s*编码|Base64\s*解码|URL\s*编码|URL\s*解码)\s*(?:[：:]\s*|\r?\n)([\s\S]+)$/iu.exec(question);
  if (!entry) return '';
  const name = entry[1].replace(/\s+/gu, '').toLowerCase();
  const value = disposeFormatting(entry[2]);
  if (value.length > 12000) return '单次文本工具最多可处理 12,000 个字符。';
  if (!value) return '请提供要处理的文本。';
  if (name.includes('字数')) {
    const chinese = value.match(/\p{Script=Han}/gu)?.length || 0;
    const words = value.match(/[\p{Alphabetic}\p{Number}]+(?:['’][\p{Alphabetic}]+)*/gu)?.filter(word => !/\p{Script=Han}/u.test(word)).length || 0;
    return '字符数 **' + [...value].length + '**，汉字 **' + chinese + '**，非汉字词或数字项 **' + words + '**，行数 **' + value.split(/\r\n?|\n/u).length + '**。';
  }
  if (name.includes('json')) {
    try {
      const formatted = JSON.stringify(JSON.parse(value), null, 2);
      return formatted.length > 22000 ? '格式化后的文本过长，请分段处理。' : outputBlock(formatted, 'json');
    } catch { return '这段内容不是有效的 JSON。请检查引号、逗号和括号。'; }
  }
  if (name.includes('sha')) return '文本 SHA-256（UTF-8）\n\n' + outputBlock(createHash('sha256').update(value).digest('hex'));
  if (name.startsWith('base64')) {
    if (name.endsWith('编码')) return outputBlock(Buffer.from(value, 'utf8').toString('base64'));
    const data = value.replace(/\s/gu, '');
    const decoded = Buffer.from(data, 'base64');
    if (!/^[A-Za-z0-9+/]+={0,2}$/u.test(data) || decoded.toString('base64').replace(/=+$/u, '') !== data.replace(/=+$/u, ''))
      return '这段内容的 Base64 格式有误。';
    try { return outputBlock(new TextDecoder('utf-8', { fatal: true }).decode(decoded)); }
    catch { return '解码结果是二进制数据或使用了其他文本编码。'; }
  }
  if (name.startsWith('url')) {
    try { return outputBlock(name.endsWith('编码') ? encodeURIComponent(value) : decodeURIComponent(value)); }
    catch { return '这段文本的 URL 编码格式有误。'; }
  }
  const lines = value.split(name.startsWith('随机') ? /[、，,\r\n]+/u : /\r\n?|\n/u).map(line => line.trim()).filter(Boolean);
  if (!lines.length) return '请提供要处理的列表。';
  if (name.startsWith('随机')) return '随机抽中\n\n' + outputBlock(lines[randomInt(lines.length)]);
  const result = name.includes('去重') ? [...new Set(lines)] : lines;
  if (name.includes('排序')) result.sort(new Intl.Collator('zh-CN', { numeric: true }).compare);
  return '处理后共 ' + result.length + ' 项。\n\n' + outputBlock(result.join('\n'));
}
