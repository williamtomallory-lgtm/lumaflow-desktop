import MarkdownIt from 'markdown-it';
import { common, createLowlight } from 'lowlight';

const markdown = new MarkdownIt({ html: false, linkify: true, breaks: true, maxNesting: 24 });
const lowlight = createLowlight(common);
const plain = new Set(['text', 'txt', 'plaintext', 'plain', 'output', 'console']);
const identifierLanguages = new Set(['python', 'py', 'javascript', 'js', 'mjs', 'jsx', 'typescript', 'ts', 'tsx']);
const tags = new Set('p h1 h2 h3 h4 h5 h6 em strong s blockquote ul ol li table thead tbody tr th td a'.split(' '));

export function safeMarkdownLink(value) {
  if (!/^https?:\/\//i.test(value || '')) return '';
  try {
    const url = new URL(value);
    return url.username || url.password ? '' : value;
  } catch { return ''; }
}

function highlight(h, value, language) {
  if (!language || plain.has(language) || value.length > 14000 || !lowlight.registered(language)) return value;
  let tree;
  try { tree = lowlight.highlight(language, value); }
  catch { return value; }
  function render(node, key, withinToken = false) {
    if (node.type === 'text') {
      if (withinToken || !identifierLanguages.has(language)) return node.value;
      return node.value.split(/([$_\p{ID_Start}][$_\p{ID_Continue}]*)/u).map((part, index) => index % 2
        ? h('span', { key: key + ':' + index, className: 'hljs-variable' }, part) : part);
    }
    return h('span', { key, className: node.properties.className.join(' ') },
      node.children.map((child, index) => render(child, index, true)));
  }
  return tree.children.map((node, key) => render(node, key));
}

function renderCode(h, token, key, { copy, editCode, busy }) {
  const language = token.info?.trim().split(/\s+/u)[0].toLowerCase() || '';
  const value = token.content.replace(/\n$/u, '');
  const output = plain.has(language);
  const label = output ? '文本' : language || '代码';
  const canEdit = editCode && language && !output && lowlight.registered(language);
  return h('div', { key, className: 'lc-code' },
    h('div', null, h('span', null, label), h('span', { className: 'lc-code-actions' },
      canEdit ? h('button', { type: 'button', disabled: busy, onClick: () => editCode(value, language) }, '检查与保存') : null,
      copy ? h('button', { type: 'button', onClick: () => copy(value) }, output ? '复制输出' : '复制代码') : null)),
    h('pre', { tabIndex: 0, 'aria-label': label }, h('code', null, highlight(h, value, language))));
}

export function renderMarkdown(h, value, options = {}) {
  const { link, allowedLinks } = options;
  function render(tokens) {
    const stack = [{ children: [] }];
    for (const [key, token] of tokens.entries()) {
      let current = stack.at(-1);
      if (token.nesting === 1) {
        stack.push({ children: [], token, key });
        continue;
      }
      if (token.nesting === -1) {
        const frame = stack.pop();
        current = stack.at(-1);
        const { tag, hidden } = frame.token;
        if (hidden || !tags.has(tag)) { current.children.push(...frame.children); continue; }
        const attributes = { key: frame.key };
        let element = /^h[1-6]$/u.test(tag) ? 'h' + Math.min(6, Number(tag[1]) + 2) : tag;
        if (tag === 'a') {
          const url = safeMarkdownLink(frame.token.attrGet('href'));
          if (url && (!allowedLinks || allowedLinks.has(url)) && link) {
            attributes.href = url;
            attributes.onClick = event => { event.preventDefault(); link(url); };
            attributes.title = frame.token.attrGet('title') || undefined;
          } else element = 'span';
        }
        if (tag === 'ol') attributes.start = Number(frame.token.attrGet('start')) || undefined;
        if (tag === 'th') attributes.scope = 'col';
        if (tag === 'th' || tag === 'td') {
          const alignment = /^text-align:(left|center|right);?$/u.exec(frame.token.attrGet('style') || '')?.[1];
          if (alignment) attributes.style = { textAlign: alignment };
        }
        const contents = h(element, tag === 'table' ? {} : attributes, frame.children);
        current.children.push(tag === 'table' ? h('div', { key: frame.key, className: 'lc-table' }, contents) : contents);
        continue;
      }
      switch (token.type) {
        case 'inline': current.children.push(...render(token.children || [])); break;
        case 'text': current.children.push(token.content); break;
        case 'image': current.children.push(token.content); break;
        case 'code_inline': current.children.push(h('code', { key }, token.content)); break;
        case 'hardbreak': case 'softbreak': current.children.push(h('br', { key })); break;
        case 'hr': current.children.push(h('hr', { key })); break;
        case 'fence': case 'code_block': current.children.push(renderCode(h, token, key, options)); break;
      }
    }
    return stack[0].children;
  }
  return render(markdown.parse(String(value ?? ''), {}));
}
