const icons = {
  plus: 'M12 5v14M5 12h14', more: 'M5 12h.01M12 12h.01M19 12h.01',
  panel: 'M3 5h18v14H3zM9 5v14', pin: 'M9 4h6l-1 5 3 3v2H7v-2l3-3-1-5M12 14v7',
  copy: 'M9 9h11v11H9zM15 9V4H4v11h5', edit: 'm4 16-1 5 5-1L20 8l-4-4L4 16zM13 7l4 4',
  down: 'm6 10 6 6 6-6', arrowDown: 'M12 4v16m-6-6 6 6 6-6', right: 'm9 6 6 6-6 6',
  speaker: 'M4 9h4l5-4v14l-5-4H4zM16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12',
  stop: 'M8 8h8v8H8z', thumb: 'M8 10l4-6c2 0 2 2 1 5h5c1 0 2 1 2 2l-1.5 7c-.2 1-1 2-2 2H8zM4 10h4v10H4z',
  thumbDown: 'm8 14 4 6c2 0 2-2 1-5h5c1 0 2-1 2-2l-1.5-7c-.2-1-1-2-2-2H8zM4 4h4v10H4z',
  mark: 'M3 10l18-7-7 18-3-8zM11 13 21 3', close: 'm6 6 12 12m0-12L6 18',
};
export function chatGlyph(h, name, size = 18) {
  return h('svg', { viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor',
    strokeWidth: name === 'more' ? 3 : 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
    h('path', { d: icons[name] }));
}

const inlineToken = /(\x60[^\x60\n]+\x60|\*\*[^*\n]+\*\*|(?<!\*)\*[^*\n]+\*(?!\*)|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/g;
function inline(h, text, link) {
  return text.split(inlineToken).map((part, key) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) return h('strong', { key }, part.slice(2, -2));
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) return h('em', { key }, part.slice(1, -1));
    if (part.startsWith('\x60') && part.endsWith('\x60') && part.length > 2) return h('code', { key }, part.slice(1, -1));
    const match = part.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/i);
    return match ? h('a', { key, href: match[2], onClick: event => { event.preventDefault(); link(match[2]); } }, match[1]) : part;
  });
}

export function renderAnswer(h, text, { link, copy }) {
  const lines = text.replace(/\r\n/g, '\n').split('\n'), blocks = [];
  const listPattern = /^\s*(?:([-+*])|(\d+)[.)])\s+(\S.*)$/;
  const fencePattern = /^\s*([\x60]{3,}|~{3,})([\w+#.-]*)\s*$/;
  const heading = /^\s*(#{1,6})\s+(.+)$/;
  const quote = /^\s*>\s?/;
  const cells = line => line.trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.trim());
  for (let i = 0; i < lines.length;) {
    const line = lines[i], key = i++;
    if (!line.trim()) continue;
    const fence = line.match(fencePattern);
    if (fence) {
      const code = [];
      const close = new RegExp('^\\s*' + fence[1][0] + '{' + fence[1].length + ',}\\s*$');
      while (i < lines.length && !close.test(lines[i])) code.push(lines[i++]);
      if (i < lines.length) i++;
      const value = code.join('\n');
      blocks.push(h('div', { key, className: 'lc-code' }, h('div', null, h('span', null, fence[2] || '代码'),
        copy ? h('button', { type: 'button', onClick: () => copy(value) }, '复制代码') : null), h('pre', null, h('code', null, value))));
      continue;
    }
    const title = line.match(heading);
    if (title) { blocks.push(h('h' + Math.min(6, title[1].length + 2), { key }, inline(h, title[2], link))); continue; }
    if (line.includes('|') && lines[i]?.includes('|') && cells(lines[i]).every(cell => /^:?-{3,}:?$/.test(cell))) {
      const headers = cells(line), rows = [];
      i++;
      while (i < lines.length && lines[i].includes('|')) rows.push(cells(lines[i++]));
      blocks.push(h('div', { key, className: 'lc-table' }, h('table', null,
        h('thead', null, h('tr', null, headers.map((cell, index) => h('th', { key: index, scope: 'col' }, inline(h, cell, link))))),
        h('tbody', null, rows.map((row, index) => h('tr', { key: index }, headers.map((_, column) => h('td', { key: column }, inline(h, row[column] || '', link)))))))));
      continue;
    }
    const first = line.match(listPattern);
    if (first) {
      const ordered = Boolean(first[2]), items = [];
      let next = first;
      do {
        items.push(h('li', { key: items.length }, inline(h, next[3], link)));
        next = lines[i]?.match(listPattern);
        if (!next || Boolean(next[2]) !== ordered) break;
        i++;
      } while (true);
      blocks.push(h(ordered ? 'ol' : 'ul', { key, start: ordered ? Number(first[2]) : undefined }, items));
      continue;
    }
    if (quote.test(line)) {
      const quoted = [line.replace(quote, '')];
      while (i < lines.length && quote.test(lines[i])) quoted.push(lines[i++].replace(quote, ''));
      blocks.push(h('blockquote', { key }, quoted.map((part, index) => h('div', { key: index }, inline(h, part, link)))));
      continue;
    }
    const paragraph = [line];
    while (i < lines.length && lines[i].trim() && ![heading, fencePattern, listPattern, quote].some(pattern => pattern.test(lines[i]))) {
      if (lines[i].includes('|') && lines[i + 1]?.includes('|') && cells(lines[i + 1]).every(cell => /^:?-{3,}:?$/.test(cell))) break;
      paragraph.push(lines[i++]);
    }
    blocks.push(h('p', { key }, inline(h, paragraph.join('\n'), link)));
  }
  return blocks;
}

export function elapsed(ms) {
  if (ms > 0 && ms < 1000) return '不到 1 秒';
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return seconds + ' 秒';
  const hours = Math.floor(seconds / 3600);
  return (hours ? hours + ' 小时 ' : '') + Math.floor(seconds % 3600 / 60) + ' 分 ' + seconds % 60 + ' 秒';
}

