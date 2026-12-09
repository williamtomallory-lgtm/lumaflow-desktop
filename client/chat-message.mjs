export { renderMarkdown as renderAnswer } from './chat-markdown.mjs';

const icons = {
  plus: 'M12 5v14M5 12h14', more: 'M5 12h.01M12 12h.01M19 12h.01',
  panel: 'M3 5h18v14H3zM9 5v14', pin: 'M9 4h6l-1 5 3 3v2H7v-2l3-3-1-5M12 14v7',
  copy: 'M9 9h11v11H9zM15 9V4H4v11h5', edit: 'm4 16-1 5 5-1L20 8l-4-4L4 16zM13 7l4 4',
  down: 'm6 10 6 6 6-6', arrowDown: 'M12 4v16m-6-6 6 6 6-6', right: 'm9 6 6 6-6 6',
  speaker: 'M4 9h4l5-4v14l-5-4H4zM16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12',
  stop: 'M8 8h8v8H8z', thumb: 'M8 10l4-6c2 0 2 2 1 5h5c1 0 2 1 2 2l-1.5 7c-.2 1-1 2-2 2H8zM4 10h4v10H4z',
  thumbDown: 'm8 14 4 6c2 0 2-2 1-5h5c1 0 2-1 2-2l-1.5-7c-.2-1-1-2-2-2H8zM4 4h4v10H4z',
  mark: 'M3 10l18-7-7 18-3-8zM11 13 21 3', close: 'm6 6 12 12m0-12L6 18',
  message: 'M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l1.5-3A7.5 7.5 0 1 1 20 11.5Z',
  globe: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM3 12h18M12 3a15 15 0 0 1 0 18 15 15 0 0 1 0-18Z',
  external: 'M13 5h6v6m0-6-9 9m7-1v6H5V7h6',
  download: 'M12 3v12m-5-5 5 5 5-5M5 17v4h14v-4',
  paperclip: 'M8 12.5l6.7-6.7a3 3 0 0 1 4.2 4.2l-9 9a4.5 4.5 0 0 1-6.4-6.4l9-9m-5.5 11.2 7.1-7.1',
  folder: 'M3 7V5h6l2 2h10v12H3zM3 9h18',
  library: 'M5 5h14v14H5zM3 5h18M9 10h6',
  doc: 'M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6',
  mic: 'M9 10V7a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0v-2M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3',
  check: 'm5 12 4 4L19 6',
  up: 'M12 19V5m-6 6 6-6 6 6',
};
export function chatGlyph(h, name, size = 18) {
  return h('svg', { viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor',
    strokeWidth: name === 'more' ? 3 : 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
    h('path', { d: icons[name] }));
}

export function webSources(sources) {
  const result = new Map();
  for (const source of Array.isArray(sources) ? sources : []) {
    if (typeof source?.url !== 'string' || !/^https?:\/\//i.test(source.url) || /[\s\u0000-\u001f]/u.test(source.url)) continue;
    let url;
    try { url = new URL(source.url); } catch { continue; }
    if (url.username || url.password || result.has(source.url)) continue;
    const title = typeof source.title === 'string' ? source.title.trim().slice(0, 240) : '';
    const number = Number.isInteger(source.number) && source.number > 0 && source.number <= 32
      ? source.number : result.size + 1;
    result.set(source.url, { url: source.url, title: title || url.hostname, number });
  }
  return [...result.values()];
}

export function elapsed(ms) {
  if (ms > 0 && ms < 1000) return '不到 1 秒';
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return seconds + ' 秒';
  const hours = Math.floor(seconds / 3600);
  return (hours ? hours + ' 小时 ' : '') + Math.floor(seconds % 3600 / 60) + ' 分 ' + seconds % 60 + ' 秒';
}
