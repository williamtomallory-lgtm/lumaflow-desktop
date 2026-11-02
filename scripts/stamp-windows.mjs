import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import release from '../release.mjs';

export async function stampWindows(root, executable, sourceExecutableSHA256) {
  if (process.platform !== 'win32') return;
  const editor = process.env.LUMAFLOW_RCEDIT || path.join(root, 'tools/rcedit-x64.exe');
  const hash = createHash('sha256').update(await fs.readFile(editor)).digest('hex');
  if (hash !== '3e7801db1a5edbec91b49a24a094aad776cb4515488ea5a4ca2289c400eade2a') throw new Error('请使用 README 指定的 Electron rcedit 2.0.0 资源编辑器。');
  const copyright = await promisify(execFile)(editor, [executable, '--get-version-string', 'LegalCopyright'], { windowsHide: true, timeout: 10000 });
  await fs.writeFile(path.join(root, 'app/THIRD-PARTY-NOTICES.txt'), 'Original desktop application copyright notice:\n' + copyright.stdout.trim() + '\n\nAdditional dependencies retain their original license and copyright notices. The original installation is unchanged.\n', 'utf8');
  await promisify(execFile)(editor, [executable, '--set-icon', path.join(root, 'branding/logo.ico'), '--set-version-string', 'ProductName', release.product,
    '--set-version-string', 'FileDescription', 'LumaFlow 桌面工作空间', '--set-version-string', 'InternalName', 'LumaFlow', '--set-version-string', 'OriginalFilename', 'LumaFlow.exe',
    '--set-version-string', 'CompanyName', 'LumaFlow', '--set-version-string', 'LegalCopyright', 'Third-party notices: THIRD-PARTY-NOTICES.txt', '--set-file-version', release.version, '--set-product-version', release.version], { windowsHide: true, timeout: 30000 });
  const executableSHA256=createHash('sha256').update(await fs.readFile(executable)).digest('hex');
  const iconSHA256=createHash('sha256').update(await fs.readFile(path.join(root,'branding/logo.ico'))).digest('hex');
  await fs.writeFile(path.join(root, 'verification/executable-branding.json'), JSON.stringify({ product: release.product, version: release.version, icon: 'branding/logo.ico', editor: 'electron/rcedit v2.0.0', editorSHA256: hash, sourceExecutableSHA256,executableSHA256,iconSHA256, stampedAt: new Date().toISOString() }, null, 2));
}
