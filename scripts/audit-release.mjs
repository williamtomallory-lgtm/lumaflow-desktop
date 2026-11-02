import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
const needles = [];
try { needles.push((await fs.readFile(path.join(root, 'data/local-token.txt'), 'utf8')).trim()); } catch (error) { if (error.code !== 'ENOENT') throw error; }
try {
  const state = JSON.parse(await fs.readFile(path.join(root, 'data/local-state.json'), 'utf8'));
  for (const provider of state.config.providers) if (provider.apiKey?.length >= 12) needles.push(provider.apiKey);
} catch (error) { if (error.code !== 'ENOENT') throw error; }
const violations = [];
for (const file of files) {
  if (/^(?:data|gateway|app|logs|verification|releases|runtime|node_modules|\.local-data)\//i.test(file) || /\.(?:exe|asar|xlsx?|sqlite\w*|db|webm|mp4|pem|key)$/i.test(file) || /(?:\.env(?:\.|$)|import-lumaflow-library|publish-v05)/.test(file)) violations.push({ file, reason: 'private or generated artifact' });
  const content = execFileSync('git', ['show', ':' + file], { cwd: root, maxBuffer: 5 * 1024 * 1024 });
  if (needles.some(value => value && content.includes(Buffer.from(value)))) violations.push({ file, reason: 'local credential match' });
  if (/\.(?:mjs|js|cjs|py|ps1|md|html|json|ya?ml|css|svg)$/i.test(file)) {
    const source = content.toString('utf8');
    if (/\bgh[opusr]_[A-Za-z\d]{20,}\b|github_pat_[A-Za-z\d_]{20,}|\bAIza[A-Za-z\d_-]{25,}\b/.test(source)) violations.push({ file, reason: 'credential pattern' });
    if (/wxid_[a-z\d]{8,}|[C-E]:[\\/]Users[\\/]Willi[\\/]/i.test(source)) violations.push({ file, reason: 'personal machine path' });
  }
}
if (!files.length) throw new Error('No staged project source files');
console.log(JSON.stringify({ status: violations.length ? 'FAIL' : 'PASS', stagedFiles: files.length, privateArtifactsExcluded: true, localCredentialsScanned: needles.length, violations }));
if (violations.length) process.exitCode = 1;
