import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';

const root = fileURLToPath(new URL('../', import.meta.url));
const pythonBinary = path.join(root, 'runtime', 'laya-python', process.platform === 'win32' ? 'python.exe' : 'bin/python');
const pythonModule = path.join(root, 'runtime', 'code-sandbox', 'cpython', 'python.wasm');
const engine = path.join(root, 'runtime', 'code-sandbox', 'engine', 'wasmtime', '__init__.py');
const require = createRequire(import.meta.url);
let activeRuns = 0;
const languages = new Map([['python','python'],['py','python'],['javascript','javascript'],['js','javascript'],['mjs','javascript']]);
export const sandboxLanguage = value => languages.get(String(value).toLowerCase()) || '';
export const sandboxCodeLimit = 24_000;

export function wantsCodeRun(question) {
  const prose = question.replace(/(^|\n)[\t ]*\x60{3,}[^\n]*\n[\s\S]*?\n[\t ]*\x60{3,}(?=\n|$)/gu, '$1').trim();
  if (/(?:不要|不必|不用|无需|不需要|别|禁止)(?:实际|直接|帮我|真的)?(?:运行|执行|试跑)|仅做语法检查|\b(?:don't|do not|without)\s+(?:run|execute)\b/iu.test(prose)) return false;
  return /(?:^|[，。；\n]\s*)(?:(?:请|帮我|麻烦)\s*)*(?:运行|执行|试跑|跑一下|跑一遍)(?:$|(?=[^\p{L}])|(?=这|那|上|下|以|附件|代|程|脚|一|并|看|它|我|测试|一段|python|javascript|js))|(?:并|然后|再)(?:帮我|实际)?(?:运行(?:一下|代码|测试|验证|它)?|执行(?:一下|代码|它)?)(?=[。！？!?，,；\s]|$)|\b(?:please\s+)?(?:run|execute)\s+(?:this|the|my|that|it|python|javascript|js|code|script|the previous)\b/iu.test(prose);
}

export function sandboxReady(language) {
  if (language === 'python') return existsSync(pythonBinary) && existsSync(pythonModule) && existsSync(engine);
  try { return language === 'javascript' && Boolean(require.resolve('quickjs-emscripten')); }
  catch { return false; }
}

export function runSandbox(language, code, signal) {
  if (!sandboxReady(language)) return Promise.resolve({ status: 'unavailable' });
  if (typeof code !== 'string' || !code.trim() || code.length > sandboxCodeLimit) return Promise.resolve({ status: 'size' });
  if (activeRuns >= 2) return Promise.resolve({ status: 'busy' });
  signal?.throwIfAborted();
  const python = language === 'python';
  const binary = python ? pythonBinary : process.execPath;
  const args = python ? ['-I', '-B', path.join(root, 'server', 'chat-sandbox-python.py')]
    : [path.join(root, 'server', 'chat-sandbox-js.mjs')];
  const started = performance.now();
  activeRuns++;
  return new Promise(resolve => {
    const environment = Object.fromEntries(['SystemRoot','WINDIR','TEMP','TMP','PROCESSOR_ARCHITECTURE','PROCESSOR_ARCHITEW6432'].flatMap(key => process.env[key] ? [[key, process.env[key]]] : []));
    const child = execFile(binary, args, { encoding: 'utf8', windowsHide: true, timeout: 13000, maxBuffer: 48 * 1024,
      env: { ...environment, ...(python ? { PYTHONIOENCODING: 'utf-8' } : {}) }, signal }, (error, stdout, stderr) => {
      activeRuns--;
      const limited = ['ERR_CHILD_PROCESS_STDIO_MAXBUFFER','ETIMEDOUT'].includes(error?.code) || error?.killed ||
        (error && /^(?:InternalError: interrupted|运行超过计算量限制)/mu.test(stderr));
      resolve({ status: limited ? 'limit' : error ? 'error' : 'ok', stdout: stdout.slice(0, 7800), stderr: stderr.slice(0, 6800),
        truncated: stdout.length > 7800 || stderr.length > 6800, elapsedMs: Math.round(performance.now() - started) });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(code, 'utf8');
  }).then(result => { signal?.throwIfAborted(); return result; });
}

function codeBlock(value) {
  const runs = value.match(/\x60+/gu) || [];
  const fence = '\x60'.repeat(Math.max(3, ...runs.map(run => run.length + 1)));
  return fence + 'text\n' + value.trimEnd() + '\n' + fence;
}

export function sandboxReport(language, result) {
  const name = language === 'python' ? 'Python' : 'JavaScript';
  const heading = '### 代码运行 · ' + name;
  const messages = {
    unavailable: '此语言的本机虚拟环境尚未安装。',
    size: '代码为空或超出单次运行上限（' + sandboxCodeLimit.toLocaleString('zh-CN') + ' 字符）。',
    busy: '本机虚拟环境正忙，请稍后再试。',
    limit: '已达到运行时间或输出大小限制，本次运行已停止。',
    error: '代码运行时出错。',
    ok: '运行完成。',
  };
  const lines = [heading, messages[result.status] + (result.elapsedMs === undefined ? '' : ' 用时 ' + (result.elapsedMs / 1000).toFixed(2) + ' 秒。')];
  if (result.stdout?.trim()) lines.push('标准输出\n\n' + codeBlock(result.stdout));
  if (result.stderr?.trim()) lines.push('运行提示\n\n' + codeBlock(result.stderr));
  if (!result.stdout?.trim() && !result.stderr?.trim() && result.status === 'ok') lines.push('没有产生输出。可以用 ' + (language === 'python' ? 'print()' : 'console.log()') + ' 显示结果。');
  if (result.truncated) lines.push('输出过长，已截取前半部分。');
  return lines.join('\n\n');
}
