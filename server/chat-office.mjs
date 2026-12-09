import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { documentFormats, textFormats } from './chat-intent.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const office = fileURLToPath(new URL('./chat-office.py', import.meta.url));
const imageTool = fileURLToPath(new URL('./chat-image-ocr.ps1', import.meta.url));
const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const extensions = new Map([['python','py'],['javascript','js'],['typescript','ts'],['markdown','md'],['text','txt']]);

function invoke(binary, args, { input, signal, timeout = 35000 } = {}) {
  return new Promise((resolve, reject) => {
    const proc = execFile(binary, args, {
      cwd: root, encoding: 'utf8', windowsHide: true, timeout, signal, maxBuffer: 12 * 1024 * 1024,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
    }, (error, stdout, stderr) => {
      if (error) reject(Object.assign(error, { diagnostic: stderr }));
      else resolve(stdout);
    });
    if (input === undefined) proc.stdin.end();
    else {
      proc.stdin.on('error', () => {});
      proc.stdin.end(input, 'utf8');
    }
  });
}

async function python(command, body, file) {
  const runtime = path.join(root, 'runtime/laya-python/python.exe');
  const binary = existsSync(runtime) ? runtime : process.env.LUMAFLOW_DOCUMENT_PYTHON ||
    (existsSync('D:/Anaconda/python.exe') ? 'D:/Anaconda/python.exe' : 'python');
  let result;
  try { result = JSON.parse(await invoke(binary, [office, command, ...(file ? [file] : [])], { input: JSON.stringify(body) })); }
  catch { throw fail('本机工具读取失败或超时，请检查文件内容并重试。', 422); }
  if (!result.ok) throw fail(result.error || '本机工具未能处理输入。', 422);
  return result.result;
}

export async function recognizeChatImage(file, signal) {
  if (process.platform !== 'win32') return '';
  try {
    const data = await invoke('powershell.exe', ['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned',
      '-File',imageTool,'-SourcePath',file], { signal, timeout: 17000 });
    return data.trim().slice(0, 25000);
  } catch {
    signal?.throwIfAborted();
    return '';
  }
}

function content(body, limit) {
  if (typeof body.text !== 'string' || !body.text.trim() || body.text.length > limit) throw fail('内容需在 ' + limit + ' 字以内，并且不能为空。');
  return body.text;
}

function filename(title, extension) {
  const base = String(title || '').trim().slice(0, 90).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/u, '');
  const safe = /^((CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$))|^$/iu.test(base) ? 'LumaFlow' : base;
  return safe + '.' + extension;
}

export async function editChatOffice(file, replacement) {
  return {
    name: filename(file.name.replace(/\.[^.]+$/u, '') + '-修订', file.extension),
    ...await python('edit-document', { ...replacement, format: file.extension }, file.disk),
  };
}

export async function createSalesOrderFiles(order) {
  const result = await python('sales-order', order);
  return result.map(({ format, base64 }) => ({ format, base64, name: filename('销售订单-' + order.header.number, format) }));
}

export async function handleChatTools({ pathname, method, body, resolveSpreadsheet }) {
  if (method !== 'POST') throw fail('不支持此操作。', 405);
  const route = pathname.split('/').at(-1);
  if (route === 'inspect' || route === 'calculate') {
    const file = resolveSpreadsheet(body.fileId);
    const result = await python(route, body, file.disk);
    return route === 'calculate' ? { ...result, name: filename(file.name.replace(/\.[^.]+$/u,'' ) + '-核算', 'xlsx') } : result;
  }
  if (route === 'export') {
    const value = content(body, 100000);
    if (body.format === 'docx') {
      const title = String(body.title || 'LumaFlow 文档').slice(0, 90);
      return { name: filename(title, 'docx'), ...await python('word', { title, text: value }) };
    }
    const ext = extensions.get(body.format) || body.format;
    if (!documentFormats.has(ext)) throw fail('不支持此输出格式。');
    if (ext === 'json') {
      try { JSON.parse(value); }
      catch { throw fail('生成的 JSON 格式无效，请重试。', 422); }
    }
    const result = textFormats.has(ext) ? { base64: Buffer.from(value, 'utf8').toString('base64') } :
      await python('create-document', { format: ext, title: String(body.title || 'LumaFlow').slice(0, 90), text: value });
    return { name: filename(body.title, ext), ...result };
  }
  if (route === 'check') {
    const text = content(body, 64000);
    if (body.language === 'python') return python('python', { text });
    if (body.language === 'json') {
      try { JSON.parse(text); return { valid: true }; }
      catch (error) { return { valid: false, detail: error.message.slice(0, 360) }; }
    }
    if (body.language === 'javascript') {
      try { await invoke(process.execPath, ['--input-type=module','--check'], { input: text, timeout: 5000 }); return { valid: true }; }
      catch (error) {
        const diagnostic = error.diagnostic?.split(/\r?\n/u).filter(line => /(?:\[stdin\]|SyntaxError)/u.test(line)).slice(0, 2).join(' · ');
        if (!diagnostic) throw fail('JavaScript 检查工具暂不可用。', 422);
        return { valid: false, detail: diagnostic.replace('[stdin]', '代码').slice(0, 400) };
      }
    }
    throw fail('当前支持检查 Python、JavaScript 和 JSON。');
  }
  throw fail('工具不存在。', 404);
}
