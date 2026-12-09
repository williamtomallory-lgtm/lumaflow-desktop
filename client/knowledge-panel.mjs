export function createProductImages({ React, h, request, Button, SkeletonRows }) {
  const imageLabels = { gallery: '商品图', detail: '详情图', specification: '规格图', historical: '历史截图' };
  return function ProductImages({ images, productName }) {
    const [index, setIndex] = React.useState(0);
    const [loaded, setLoaded] = React.useState(null);
    const [expanded, setExpanded] = React.useState(false);
    const [retry, setRetry] = React.useState(0);
    const image = images[index];
    const route = image?.route;
    React.useEffect(() => {
      if (!route) return;
      let active = true;
      request(route).then(({ src }) => {
        if (active) setLoaded({ route, src });
      }).catch(() => {
        if (active) setLoaded({ route, failed: true });
      });
      return () => { active = false; };
    }, [route, retry]);
    if (!image) return h('p', { className: 'lf-preview-meta' }, '此商品没有关联图片。');
    const current = loaded?.route === route ? loaded : null;
    const label = imageLabels[image.role] || '商品图片';
    function select(next) {
      setIndex(next);
      setExpanded(false);
      setLoaded(null);
    }
    return h('section', { className: 'lf-product-gallery', 'aria-label': '商品图片' },
      h('div', { className: 'lf-product-gallery-toolbar' },
        h('span', { role: 'status' }, label + ' ' + (index + 1) + ' / ' + images.length),
        h('div', { className: 'lf-actions' },
          images.length > 1 ? h(Button, { disabled: index === 0, onClick: () => select(index - 1) }, '上一张') : null,
          images.length > 1 ? h(Button, { disabled: index + 1 >= images.length, onClick: () => select(index + 1) }, '下一张') : null,
          h(Button, { disabled: !current?.src, onClick: () => setExpanded(value => !value), 'aria-pressed': expanded }, expanded ? '适应窗口' : '放大'))),
      h('div', { className: 'lf-product-image' + (expanded ? ' expanded' : ''), 'aria-busy': !current },
        !current ? h(SkeletonRows, { label: '正在读取商品图片…' })
          : current.failed ? h('div', { className: 'lf-product-image-error' },
            h('p', { role: 'alert' }, '这张图片暂时无法读取。'),
            h(Button, { onClick: () => { setLoaded(null); setRetry(value => value + 1); } }, '重试'))
          : h('img', { src: current.src, alt: productName + ' ' + label + ' ' + (index + 1),
            onError: () => setLoaded(value => value?.route === route ? { route, failed: true } : value) })));
  }
}
export function createKnowledgePanel(ui) {
  const { React, h, api, request, upload, unwrap, formatBytes, Icon, Button, Modal, AgentSelect, SkeletonRows, confirmAction } = ui;
  const ProductImages = createProductImages(ui);
  return function KnowledgePanel({ agents = [], onAgentsChanged = () => {} }) {
    const unique = [...new Map(agents.map(agent => [agent.id, agent])).values()];
    const [agentId, setAgentId] = React.useState(0), [query, setQuery] = React.useState(''), [type, setType] = React.useState('all');
    const [data, setData] = React.useState({ documents: [], summary: {}, matches: [] }), [loading, setLoading] = React.useState(true);
    const [busy, setBusy] = React.useState(''), [notice, setNotice] = React.useState(''), [error, setError] = React.useState('');
    const [preview, setPreview] = React.useState(null), [dragging, setDragging] = React.useState(false);
    const [dataAgent, setDataAgent] = React.useState(0);
    const [loadedQuery, setLoadedQuery] = React.useState('');
    const fileInput = React.useRef(null), searchInput = React.useRef(null), generation = React.useRef(0), actionLock = React.useRef(false), dragDepth = React.useRef(0);
    React.useEffect(() => {
      let active = true;
      api.localWorkspaceContext().then(unwrap).then(context => { if (active) setAgentId(unique.some(agent => agent.id === context.knowledgeAgentId) ? context.knowledgeAgentId : unique[0]?.id || 0); }).catch(() => { if (active) setAgentId(unique[0]?.id || 0); });
      return () => { active = false; };
    }, []);
    React.useEffect(() => { if (!agentId && unique.length) setAgentId(unique[0].id); }, [agents]);
    async function reload(id = agentId, keyword = query) {
      if (!id) return;
      const run = ++generation.current; setLoading(true);
      try { const next = await request('/local/knowledge?agent_id=' + id + '&query=' + encodeURIComponent(keyword)); if (run === generation.current) { setData(next); setDataAgent(id); setLoadedQuery(keyword); } }
      catch (failure) { if (run === generation.current) setError(failure.message); }
      finally { if (run === generation.current) setLoading(false); }
    }
    React.useEffect(() => { setError(''); const timer = setTimeout(() => void reload(agentId, query), query ? 250 : 0); return () => { clearTimeout(timer); generation.current++; }; }, [agentId, query]);
    async function addFiles(files) {
      if (!agentId || actionLock.current || !files?.length) return; actionLock.current = true;
      setError(''); setNotice('');
      const selected = [...files]; let added = 0;
      try {
        for (let index = 0; index < selected.length; index++) {
          const file = selected[index];
          setBusy(`正在处理 ${index + 1}/${selected.length}：${file.name}`);
          await upload({ kind: 'knowledge', agentId, name: file.name, type: file.type, bytes: await file.arrayBuffer() }); added++;
        }
        setNotice(`已处理 ${added} 份资料，相同原件不会重复加入。`);
      } catch (failure) { setError(`已处理 ${added} 份。` + failure.message); }
      finally { setBusy(''); if (fileInput.current) fileInput.current.value = ''; try { await reload(); await onAgentsChanged(); } finally { actionLock.current = false; } }
    }
    async function openPreview(document, { page = 1, chunk } = {}) {
      if (actionLock.current) return; actionLock.current = true;
      setError(''); setBusy('正在读取资料…');
      try {
        const selected = Number.isInteger(chunk) ? 'chunk=' + chunk : 'page=' + page;
        setPreview(await request('/local/knowledge/' + document.id + '/preview?' + selected));
      }
      catch (failure) { setError(failure.message); }
      finally { setBusy(''); actionLock.current = false; }
    }
    async function perform(document, operation) {
      if (actionLock.current) return; actionLock.current = true;
      setError(''); setNotice('');
      try {
        if (operation === 'remove' && !await confirmAction({ title: '移除知识资料', description: '移除“' + document.file_name + '”？本机知识库中的这份原件与检索索引将被删除，导入备份会保留。', confirmLabel: '移除资料' })) return;
        setBusy(operation === 'remove' ? '正在移除资料…' : operation === 'reindex' ? '正在从原件重新建立索引…' : '等待选择保存位置…');
        if (operation === 'remove') { await request('/local/knowledge/' + document.id, 'DELETE'); setNotice('资料已移除。'); }
        else if (operation === 'reindex') { await request('/local/knowledge/' + document.id + '/reindex', 'POST', {}); setNotice('已重新读取原件并建立索引。'); }
        else { const result = unwrap(await api.localWorkspaceSaveFile({ kind: 'knowledge', id: document.id, name: document.file_name })); if (!result.canceled) setNotice('原件已保存。'); }
        await reload(); await onAgentsChanged();
      } catch (failure) { setError(failure.message); }
      finally { setBusy(''); actionLock.current = false; }
    }
    const matchingIds = new Set(data.matches.map(match => match.id));
    const openMatchedPreview = document => openPreview(document, { chunk: data.matches.find(match => match.id === document.id)?.chunk_index });
    const searching = query !== loadedQuery && !error;
    const documents = dataAgent === agentId ? data.documents.filter(document => (type === 'all' || document.file_name.toLowerCase().endsWith('.' + type)) && (!loadedQuery || document.file_name.toLowerCase().includes(loadedQuery.toLowerCase()) || matchingIds.has(document.id))) : [];
    const metrics = [['知识文件', data.summary.documents], ['产品记录', data.summary.products], ['可检索片段', data.summary.chunks], ['Excel 工作表', data.summary.worksheets]];
    return h('section', { className: 'lf-workspace lf-knowledge', 'aria-label': '知识库管理' },
      h('div', { className: 'lf-page-heading' }, h('div', null, h('h2', null, '知识库'), h('p', null, '集中管理原始资料，让每次答复都能找到依据。')),
        h('div', { className: 'lf-actions' }, h(AgentSelect, { agents: unique, value: agentId, onChange: id => { setAgentId(id); setQuery(''); }, disabled: Boolean(busy) }), h(Button, { primary: true, disabled: Boolean(busy) || !agentId, onClick: () => fileInput.current.click() }, h(Icon, { name: 'upload', size: 17 }), '上传资料'))),
      h('input', { type: 'file', multiple: true, accept: '.txt,.md,.markdown,.csv,.json,.pdf,.docx,.xlsx,.pptx,.rtf', hidden: true, ref: fileInput, 'aria-label': '上传知识资料', onChange: event => void addFiles(event.target.files) }),
      !unique.length ? h('div', { className: 'lf-notice' }, '先创建一个 Agent，再建立它的知识库。', h(Button, { onClick: () => api.openSettings('agents') }, '前往 Agent')) : null,
      h('div', { className: 'lf-metrics' }, metrics.map(([label, value]) => h('div', { key: label }, h('strong', null, dataAgent !== agentId ? '—' : value || 0), h('span', null, label)))),
      h('div', { className: 'lf-upload-area ' + (dragging ? 'dragging' : ''), onDragEnter: event => { if (!event.dataTransfer.types.includes('Files')) return; event.preventDefault(); dragDepth.current++; setDragging(true); }, onDragOver: event => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); event.dataTransfer.dropEffect = actionLock.current ? 'none' : 'copy'; } }, onDragLeave: event => { event.preventDefault(); if (--dragDepth.current <= 0) { dragDepth.current = 0; setDragging(false); } }, onDrop: event => { event.preventDefault(); dragDepth.current = 0; setDragging(false); void addFiles(event.dataTransfer.files); } },
        h('span', { className: 'lf-icon-tile' }, h(Icon, { name: 'upload', size: 24 })), h('div', null, h('strong', null, '把资料拖到这里，也可以一次上传多个文件'), h('p', null, '支持 Excel、PDF、Word、PPT、TXT、Markdown、CSV、JSON、RTF，每份不超过30MB。扫描件和图片暂不做 OCR。'))),
      busy ? h('div', { className: 'lf-notice', role: 'status' }, h('span', { className: 'lf-spinner' }), busy) : notice ? h('div', { className: 'lf-notice', role: 'status' }, notice) : null,
      error ? h('div', { className: 'lf-error', role: 'alert' }, error) : null,
      h('div', { className: 'lf-filter-row' }, h('label', { className: 'lf-search' }, h(Icon, { name: 'search', size: 18 }), h('input', { ref: searchInput, type: 'search', value: query, placeholder: '搜索型号、规格、文件名或资料内容', 'aria-label': '搜索知识库', onChange: event => setQuery(event.target.value) }), query ? h(Button, { 'aria-label': '清除搜索', onClick: () => { setQuery(''); searchInput.current?.focus(); } }, h(Icon, { name: 'close', size: 15 })) : null),
        h('select', { value: type, 'aria-label': '资料格式', onChange: event => setType(event.target.value) }, [['all', '全部格式'], ['xlsx', 'Excel'], ['json', 'JSON / 产品库'], ['pdf', 'PDF'], ['txt', '文本'], ['docx', 'Word']].map(([id, name]) => h('option', { key: id, value: id }, name))),
        h(Button, { onClick: () => { setError(''); return reload(); }, busy: loading && dataAgent === agentId, disabled: Boolean(busy) || loading }, '刷新')),
      loadedQuery && data.matches.length ? h('div', { className: 'lf-search-results', 'aria-label': '内容检索结果' },
        h('h3', null, searching ? '匹配到的来源 · 正在更新…' : '匹配到的来源'),
        data.matches.slice(0, 6).map(match => {
          const label = [match.product_model, match.product_code].filter(Boolean).join(' · ') || match.source_locator;
          return h('button', { type: 'button', key: match.id + ':' + match.chunk_index, disabled: Boolean(busy) || searching,
            'aria-label': '预览 ' + label, onClick: () => openPreview(match, { chunk: match.chunk_index }) },
          h('div', { className: 'lf-knowledge-result-title' }, h('strong', null, label), h('span', null, '预览')),
          h('p', null, match.text.slice(-300)));
        })) : null,
      h('section', { className: 'lf-card', 'aria-busy': loading || searching }, h('div', { className: 'lf-section-heading' }, h('h3', null, '资料文件'), h('span', { className: 'lf-pill', role: 'status' }, searching ? '正在搜索…' : loading ? '正在读取…' : documents.length + ' 份')),
        loading && dataAgent !== agentId ? h(SkeletonRows, { label: '正在读取知识库…' }) : !documents.length ? h('div', { className: 'lf-empty' }, h(Icon, { name: 'book', size: 30 }), h('strong', null, loading ? '正在搜索资料…' : query ? '没有找到匹配资料' : '从第一份资料开始'), h('p', null, query ? '试试型号、商品编码或较短的关键词。' : '上传文件后会在这里显示读取状态和来源。')) :
          h('div', { className: 'lf-document-list' }, documents.map(document => h('article', { key: document.id, className: 'lf-document-row' }, h('span', { className: 'lf-file-type' }, document.file_name.split('.').at(-1).toUpperCase()),
            h('div', { className: 'lf-document-info' }, h('button', { type: 'button', className: 'lf-text-title', onClick: () => openMatchedPreview(document), disabled: Boolean(busy) || searching }, document.file_name),
              h('p', null, formatBytes(document.size) + ' · ' + (document.product_count ? document.product_count + ' 款产品 · ' : '') + (document.sheet_count ? document.sheet_count + ' 个工作表 · ' : '') + (document.chunk_count || 0) + ' 个来源片段'),
              h('div', { className: 'lf-actions' }, h('span', { className: 'lf-pill ' + (document.index_status !== 'ready' ? 'muted' : '') }, document.index_status === 'ready' ? '已读取并建立索引' : '没有可检索文字'), document.customer_scope ? h('span', { className: 'lf-pill amber' }, document.customer_scope + ' · 客户专用') : null)),
            h('div', { className: 'lf-document-actions' }, h(Button, { onClick: () => openMatchedPreview(document), disabled: Boolean(busy) || searching }, '预览'), h(Button, { onClick: () => perform(document, 'original'), disabled: Boolean(busy) }, '原件'),
              h(Button, { onClick: () => perform(document, 'reindex'), disabled: Boolean(busy) }, '重新索引'), h(Button, { danger: true, onClick: () => perform(document, 'remove'), disabled: Boolean(busy) }, '移除')))))),
      h('p', { className: 'lf-footnote' }, '历史报价保留原日期与条件。客户专用订单仅用于对应客户；公式不重算，图片保留在原件中。'),
      preview ? h(Modal, { title: preview.product ? '商品预览' : '资料预览', wide: true, onClose: () => setPreview(null), busy: Boolean(busy) },
        h('h3', { className: 'lf-preview-title' }, preview.product ? preview.product.model || preview.product.code : preview.document.file_name),
        h('div', { className: 'lf-preview-meta' }, preview.product
          ? [h('span', { key: 'code' }, preview.product.code), h('span', { key: 'document' }, preview.document.file_name)]
          : [h('span', { key: 'sha' }, '原件摘要：' + preview.document.sha256.slice(0, 16)), h('span', { key: 'page' }, '第 ' + preview.page + ' / ' + preview.pages + ' 页')]),
        preview.product ? h(ProductImages, { key: preview.document.id + ':' + preview.chunks[0].product_index,
          images: preview.product.images, productName: preview.product.model || preview.product.code }) : null,
        preview.document.usage_note ? h('div', { className: 'lf-notice' }, preview.document.usage_note) : null,
        h('div', { className: 'lf-preview-chunks' }, preview.chunks.map(chunk => h('article', { key: chunk.index },
          h('h4', null, chunk.sheet ? chunk.sheet + ' · 第' + chunk.row + '行' : chunk.product_model || '片段 ' + (chunk.index + 1)),
          !preview.product && chunk.product_index !== undefined && (chunk.section === 0 || chunk.index === preview.chunks[0].index)
            ? h(Button, { disabled: Boolean(busy), onClick: () => openPreview(preview.document, { chunk: chunk.index }) }, '预览商品') : null,
          h('pre', null, chunk.text)))),
        h('div', { className: 'lf-modal-actions' },
          !preview.product ? h(Button, { disabled: busy || preview.page <= 1, onClick: () => openPreview(preview.document, { page: preview.page - 1 }) }, '上一页') : null,
          !preview.product ? h(Button, { disabled: busy || preview.page >= preview.pages, onClick: () => openPreview(preview.document, { page: preview.page + 1 }) }, '下一页') : null,
          h(Button, { primary: true, onClick: () => perform(preview.document, 'original'), disabled: Boolean(busy) }, '导出原件'))) : null);
  };
}
