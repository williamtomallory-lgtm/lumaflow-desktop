import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execute = promisify(execFile);
export async function detectPlatformPresence(platform) {
  if (process.platform !== 'win32') return { status: 'unknown', checkedAt: Date.now(), source: 'unsupported-platform' };
  if (!['wechat', 'wecom', 'qq', 'whatsapp'].includes(platform)) return { status: 'unknown', checkedAt: Date.now(), source: 'unsupported-platform' };
  try {
    const { stdout } = await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', fileURLToPath(new URL('./platform-presence.ps1', import.meta.url)), '-Platform', platform], { timeout: 5000, windowsHide: true, maxBuffer: 8192 });
    const result = JSON.parse(stdout.trim());
    return { status: ['not-open','process-only','login-required','minimized','window-open'].includes(result.status) ? result.status : 'unknown', checkedAt: Number(result.checkedAt) || Date.now(), source: 'local-window-probe' };
  } catch { return { status: 'unknown', checkedAt: Date.now(), source: 'probe-unavailable' }; }
}
