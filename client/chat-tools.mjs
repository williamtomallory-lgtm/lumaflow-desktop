const codeFormats = { python: 'Python', javascript: 'JavaScript', json: 'JSON', typescript: 'TypeScript', html: 'HTML', css: 'CSS', text: '纯文本' };
const documentFormats = { docx: 'Word 文档', pdf: 'PDF', pptx: 'PowerPoint', rtf: 'RTF', markdown: 'Markdown', text: '纯文本' };
const checkable = new Set(['python','javascript','json']);
const root = '/local/chats/library/tools/';
const alias = { py: 'python', js: 'javascript', mjs: 'javascript', ts: 'typescript', plaintext: 'text' };

export function createChatToolDialog({ h, React, Modal, request }) {
  const { useState } = React;
  return function ChatToolDialog({ tool, close, useInChat, setNotice }) {
    const documentExport = tool.kind === 'word';
    const formats = documentExport ? documentFormats : codeFormats;
    const language = alias[tool.language] || tool.language;
    const [text, setText] = useState(tool.text || '');
    const [title, setTitle] = useState(tool.title || (documentExport ? 'LumaFlow 文档' : 'LumaFlow 代码'));
    const [format, setFormat] = useState(documentExport ? 'docx' : Object.hasOwn(codeFormats, language) ? language : 'text');
    const [busy, setBusy] = useState(''), [error, setError] = useState(''), [status, setStatus] = useState('');
    const control = (label, action, props = {}) => h('button', { type: 'button', className: 'lf-button', onClick: action, disabled: !!busy, ...props }, label);
    const field = (label, node) => h('label', { className: 'lc-tool-field' }, label, node);
    async function run(label, action) {
      setBusy(label);
      setError('');
      setStatus('');
      try { await action(); }
      catch (failure) { setError(failure.message); }
      finally { setBusy(''); }
    }
    async function save() {
      const payload = await request(root + 'export', 'POST', { format, title, text });
      const result = await request('/local/chats/save-output', 'POST', payload);
      if (result.saved) { setStatus('文件已保存'); setNotice('已保存 ' + payload.name); }
    }
    async function check() {
      const result = await request(root + 'check', 'POST', { language: format, text });
      if (result.valid) setStatus('语法检查通过');
      else setError(result.detail);
    }
    const contentLabel = documentExport ? '文档内容' : '代码';
    return h(Modal, { title: documentExport ? '导出文档' : '编辑代码', onClose: close, busy: !!busy, wide: true, initialFocus: '[data-tool-focus]' },
      h('div', { className: 'lc-tool-panel' },
        h('div', { className: 'lc-tool-fields' },
          field('文件名', h('input', { value: title, maxLength: 90, 'data-tool-focus': true, disabled: !!busy, onChange: event => setTitle(event.target.value) })),
          field(documentExport ? '输出格式' : '代码语言', h('select', { value: format, disabled: !!busy, onChange: event => { setFormat(event.target.value); setStatus(''); } },
            Object.entries(formats).map(([id, name]) => h('option', { key: id, value: id }, name))))),
        field(contentLabel, h('textarea', { 'aria-label': contentLabel, className: documentExport ? '' : 'lc-code-editor', value: text, rows: 9,
          spellCheck: documentExport, maxLength: documentExport ? 32000 : 64000, disabled: !!busy,
          onChange: event => { setText(event.target.value); setStatus(''); } })),
        h('div', { className: 'lc-tool-actions' },
          !documentExport && checkable.has(format) ? control('检查语法', () => run('正在检查语法…', check), { disabled: !!busy || !text.trim() }) : null,
          !documentExport ? control('用于聊天', () => run('准备聊天草稿…', () => useInChat(text.slice(0, 13000), format))) : null,
          control(documentExport ? '下载文档' : '保存代码', () => run('正在生成文件…', save), { className: 'lf-button primary', disabled: !!busy || !text.trim() })),
        busy || status ? h('p', { className: 'lc-tool-note', role: 'status' }, busy || status) : null,
        error ? h('p', { className: 'lc-tool-problem', role: 'alert' }, error) : null));
  };
}
