const formatNames = { python: 'Python', javascript: 'JavaScript', json: 'JSON', typescript: 'TypeScript', html: 'HTML', css: 'CSS', text: '纯文本' };
const checkable = new Set(['python','javascript','json']);
const root = '/local/chats/library/tools/';
const initialColumns = { strategy: 'multiply', amount: '', quantity: '', unit: '', group: '', status: '', include: '' };
const alias = { py: 'python', js: 'javascript', mjs: 'javascript', ts: 'typescript', plaintext: 'text' };
const columnKeys = ['amount','quantity','unit','group','status'];

export function createChatToolDialog({ h, React, Modal, request }) {
    const { useState, useEffect } = React;
  return function ChatToolDialog({ tool, files, close, upload, useInChat, setNotice }) {
    const office = tool.kind === 'office', documentExport = tool.kind === 'word';
    const sheets = files.filter(file => ['xlsx','csv'].includes(file.extension));
    const [fileId, setFileId] = useState(() => tool.fileId || sheets[0]?.id || '');
    const [sheet, setSheet] = useState(''), [header, setHeader] = useState('1');
    const [sheetNames, setSheetNames] = useState([]);
    const [info, setInfo] = useState(null), [columns, setColumns] = useState(initialColumns), [result, setResult] = useState(null);
    const [text, setText] = useState(tool.text || ''), [title, setTitle] = useState(tool.title || (documentExport ? 'LumaFlow 文档' : 'lumaflow-code'));
    const [format, setFormat] = useState(() => documentExport ? 'docx' : Object.hasOwn(formatNames, alias[tool.language] || tool.language) ? alias[tool.language] || tool.language : tool.language ? 'text' : 'python');
    const [busy, setBusy] = useState(''), [error, setError] = useState(''), [status, setStatus] = useState('');
    const firstSheetFile = sheets[0]?.id;
    useEffect(() => { if (office && !fileId && firstSheetFile) setFileId(firstSheetFile); }, [office,fileId,firstSheetFile]);
    const control = (label, action, props = {}) => h('button', { type:'button', className:'lf-button', onClick:action, disabled:!!busy, ...props }, label);
    function field(label, node) { return h('label', { className:'lc-tool-field' }, label, node); }
    function entries(options) { return options.map(([id,label]) => h('option', { key:id, value:id }, label)); }
    function changeInput(action) { action(); setInfo(null); setResult(null); setError(''); }
    async function run(label, action) {
      setBusy(label); setError(''); setStatus('');
      try { await action(); } catch (failure) { setError(failure.message); } finally { setBusy(''); }
    }
    async function save(payload) {
      const saved = await request('/local/chats/save-output', 'POST', payload);
      if (saved.saved) { setStatus('文件已保存'); setNotice('已保存 ' + payload.name); }
    }
    function inspect() {
      return run('正在读取工作表…', async () => {
        const data = await request(root+'inspect', 'POST', { fileId, sheet, header:Number(header) });
        const first = pattern => String(data.columns.find(column => pattern.test(column.title))?.id ?? '');
        setInfo(data);
        setSheetNames(data.sheets);
        setSheet(data.sheet);
        setColumns({ ...initialColumns, amount:first(/^(?:amount|total|金额|价税合计|合计金额)$/iu),
          quantity:first(/^(?:qty|units|quantity|数量)$/iu), unit:first(/^(?:unit price|单价)$/iu), group:first(/^(?:region|地区|区域)$/iu) });
        setResult(null);
      });
    }
    function calculate() {
      return run('正在逐行核算…', async () => {
        const settings = Object.fromEntries(columnKeys.map(key => [key, columns[key] === '' ? null : Number(columns[key])]));
        const next = await request(root+'calculate', 'POST', { fileId, sheet, header:Number(header), strategy:columns.strategy, include:columns.include, ...settings });
        setResult(next); setStatus('核算完成');
      });
    }
    const opt = [['','请选择'], ...(info?.columns || []).map(column => [String(column.id), column.title + '（第 ' + (column.id+1) + ' 列）'])];
    function selectColumn(key, label, optional = false) {
      return field(label, h('select', { value:columns[key], disabled:!!busy, onChange:event=>{setColumns({ ...columns, [key]:event.target.value });setResult(null);} },
        entries(optional ? [['','不使用'], ...opt.slice(1)] : opt)));
    }
    const issues = columns.strategy==='amount' ? columns.amount==='' : columns.quantity===''||columns.unit==='';

    const officeForm = h(React.Fragment, null,
      !sheets.length ? h('p',null,'先上传 XLSX 或 CSV，再选择要核算的列。') : null,
      h('div',{className:'lc-tool-fields'},
        field('表格文件',h('select',{value:fileId,disabled:!!busy,'data-tool-focus':true,onChange:event=>changeInput(()=>{setFileId(event.target.value);setSheet('');setSheetNames([]);setHeader('1');})},
          entries([['','选择表格'],...sheets.map(file=>[file.id,file.name])]))),
        sheetNames.length>1 ? field('工作表',h('select',{value:sheet,disabled:!!busy,onChange:event=>changeInput(()=>setSheet(event.target.value))},entries(sheetNames.map(name=>[name,name])))) :
          sheet ? h('span',{className:'lc-tool-sheet'}, sheet) : null,
        field('表头行',h('input',{type:'number',min:1,max:100,value:header,disabled:!!busy,onChange:event=>changeInput(()=>setHeader(event.target.value))}))),
      h('div',{className:'lc-tool-actions'},control('上传表格',upload),control('读取列名',inspect,{disabled:!!busy||!fileId||!header})),
      info ? h(React.Fragment,null,
        h('div',{className:'lc-tool-fields'},
          field('核算方式',h('select',{value:columns.strategy,disabled:!!busy,onChange:event=>{setColumns({...columns,strategy:event.target.value});setResult(null);}},entries([['multiply','数量 × 单价'],['amount','求和金额列']]))),
          columns.strategy==='multiply'?selectColumn('quantity','数量列'):selectColumn('amount','金额列'),
          columns.strategy==='multiply'?selectColumn('unit','单价列'):null,
          selectColumn('group','按列分组',true),selectColumn('status','只计指定状态',true),
          columns.status!==''?field('纳入状态值',h('input',{value:columns.include,maxLength:200,disabled:!!busy,onChange:event=>{setColumns({...columns,include:event.target.value});setResult(null);}})):null),
        h('p',{className:'lc-tool-note'},'按原表逐行核算，每行四舍五入到两位小数。'),
        control('核算金额',calculate,{className:'lf-button primary',disabled:!!busy||issues||(columns.status!==''&&!columns.include.trim())})) : null,
      result ? h('section',{className:'lc-tool-result','aria-label':'核算结果'},
        h('div',null,h('strong',null,'合计 '+result.total),h('small',null,'纳入 '+result.used+' 行 · 排除 '+result.skipped+' 行')),
        result.groupCount>1 ? h('ul',null,result.groups.slice(0,10).map(group=>h('li',{key:group.label},h('span',null,group.label),h('b',null,group.amount)))) : null,
        h('div',{className:'lc-tool-actions'},control('下载 Excel',()=>run('正在保存…',()=>save({name:result.name,base64:result.base64}))),
          control('用于聊天',()=>run('准备聊天草稿…',()=>useInChat('以下是 LumaFlow 程序核算的结果，请按原数引用并整理成说明。\n工作表：'+result.sheet+
            '\n合计：'+result.total+'；纳入 '+result.used+' 行，排除 '+result.skipped+' 行。\n'+result.groups.slice(0,20).map(group=>group.label+'：'+group.amount).join('\n'),'raw'))))) : null);

    const editor = h(React.Fragment,null,
      h('div',{className:'lc-tool-fields'},
        field('文件名', h('input', { value:title,maxLength:90,'data-tool-focus':true,disabled:!!busy,onChange:event=>setTitle(event.target.value) })),
        field(documentExport?'输出格式':'代码语言', h('select',{value:format,disabled:!!busy,onChange:event=>{setFormat(event.target.value);setStatus('');}},
          entries(documentExport?[['docx','Word 文档'],['markdown','Markdown'],['text','纯文本']]:Object.entries(formatNames))))),
      field(documentExport?'文档内容':'代码', h('textarea',{'aria-label':documentExport?'文档内容':'代码',className:documentExport?'':'lc-code-editor',value:text,rows:9,
        spellCheck:documentExport,maxLength:documentExport?32000:64000,disabled:!!busy,onChange:event=>{setText(event.target.value);setStatus('');}})),
      h('div',{className:'lc-tool-actions'},
        !documentExport && checkable.has(format) ? control('检查语法',()=>run('正在检查语法…',async()=>{
          const check=await request(root+'check','POST',{language:format,text});
          if(check.valid)setStatus('语法检查通过');
          else setError(check.detail);
        }),{disabled:!!busy||!text.trim()}) : null,
        !documentExport ? control(text.trim()?'让模型修改':'让模型写代码',()=>run('准备聊天草稿…',()=>useInChat(text.slice(0,13000),format))) : null,
        control(documentExport?'下载文档':'保存代码',()=>run('正在生成文件…',async()=>save(await request(root+'export','POST',{format,title,text}))),
          {className:'lf-button primary',disabled:!!busy||!text.trim()})));
    return h(Modal,{ title:office?'表格核算':documentExport?'导出文档':'编程工具',onClose:close,busy:!!busy,wide:true,initialFocus:'[data-tool-focus]' },
      h('div',{className:'lc-tool-panel'},office?officeForm:editor,
        busy||status?h('p',{className:'lc-tool-note',role:'status'},busy||status):null,
        error?h('p',{className:'lc-tool-problem',role:'alert'},error):null));
  };
}
