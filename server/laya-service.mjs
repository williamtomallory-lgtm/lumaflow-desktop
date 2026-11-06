import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { rootDirectory } from './store.mjs';

export function createLayaService({ root = rootDirectory, spawnProcess = spawn } = {}) {
  const python = path.join(root, 'runtime/laya-python/python.exe');
  const manifestPath = path.join(root, 'runtime/laya-model/source-manifest.json');
  let child, loading, readiness, startupTimer, retryAt = 0, manifest;
  let info = { ready: false, state: 'stopped', requests: 0 };
  const pending = new Map();
  function installed() {
    if (!existsSync(python) || !existsSync(manifestPath)) return false;
    try { manifest = JSON.parse(readFileSync(manifestPath, 'utf8')); return manifest.model === 'convaiinnovations/laya-multilingual'; }
    catch { return false; }
  }
  const status = () => ({ installed: installed(), local_only: true, bundled_runtime: true, api_cost: 0,
    model: manifest?.model || 'convaiinnovations/laya-multilingual', revision: manifest?.revision || '', ...info });
  function stop(message = '本地 Laya 已停止。') {
    clearTimeout(startupTimer);
    const current = child;
    child = undefined;
    info = { ...info, ready: false, state: 'stopped' };
    readiness?.reject(new Error(message)); readiness = undefined; loading = undefined;
    for (const job of pending.values()) job.reject(new Error(message));
    pending.clear();
    current?.kill();
  }
  function start() {
    if (info.ready) return Promise.resolve(status());
    if (loading) return loading;
    if (!installed()) return Promise.reject(new Error('本地 Laya 尚未安装。'));
    if (Date.now() < retryAt) return Promise.reject(new Error('本地 Laya 正在恢复，请稍后重试。'));
    info = { ...info, state: 'loading' };
    loading = new Promise((resolve, reject) => { readiness = { resolve, reject }; });
    const result = loading;
    child = spawnProcess(python, ['-u', path.join(root, 'server/laya-worker.py')], {
      cwd: root, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', USE_TF: '0', USE_FLAX: '0',
        HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1', HF_HUB_DISABLE_TELEMETRY: '1', TOKENIZERS_PARALLELISM: 'false', DO_NOT_TRACK: '1' },
    });
    const current = child;
    const failed = () => {
      if (child !== current) return;
      retryAt = Date.now() + 30000;
      stop('本地 Laya 暂不可用，已保留原识别流程。');
      info.state = 'unavailable';
    };
    current.once('error', failed); current.once('exit', failed); current.stdin.on('error', failed);
    current.stderr.resume();
    createInterface({ input: current.stdout }).on('line', line => {
      if (line.length > 131072 || child !== current) return failed();
      let value;
      try { value = JSON.parse(line); } catch { return; }
      if (value.event === 'ready') {
        clearTimeout(startupTimer);
        info = { ...info, ready: true, state: 'ready', device: value.device, version: value.version, startup_ms: value.startup_ms,
          gpu_allocated_bytes: value.gpu_allocated_bytes, gpu_reserved_bytes: value.gpu_reserved_bytes };
        readiness?.resolve(status()); readiness = undefined;
        return;
      }
      const job = pending.get(value.id);
      if (!job) return;
      pending.delete(value.id);
      if (!value.ok) return job.reject(new Error('本地 Laya 未能完成判断。'));
      info = { ...info, requests: info.requests + 1, last_latency_ms: value.latency_ms };
      job.resolve(value);
    });
    startupTimer = setTimeout(failed, 180000);
    return result;
  }
  async function decide(state, questions, { signal, timeoutMs = 1200 } = {}) {
    signal?.throwIfAborted();
    if (!info.ready) throw new Error('本地 Laya 尚未就绪。');
    if (pending.size) throw new Error('本地 Laya 忙碌，保留原识别流程。');
    const id = randomUUID(), text = JSON.stringify({ id, state, questions });
    if (Buffer.byteLength(text) > 60000) throw new Error('Laya 输入过长。');
    let timer, abort;
    try {
      return await new Promise((resolve, reject) => {
        const finish = error => { pending.delete(id); reject(error); };
        abort = () => finish(signal.reason || new Error('Laya 判断已取消。'));
        pending.set(id, { resolve, reject });
        timer = setTimeout(() => { stop('本地 Laya 判断超时，保留原识别流程。'); retryAt = Date.now() + 30000; }, timeoutMs);
        signal?.addEventListener('abort', abort, { once: true });
        child.stdin.write(text + '\n', error => { if (error) finish(error); });
      });
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
  }
  return { status, start, decide, stop };
}
