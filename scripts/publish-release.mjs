// Run after reviewing, committing, tagging and pushing a built release.
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import release from '../release.mjs';

const root = path.resolve(import.meta.dirname, '..');
const repository = 'williamtomallory-lgtm/lumaflow-desktop';
if (release.repository !== repository || release.tag !== 'v' + release.version) throw Error('Release metadata mismatch');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
if (git('status', '--porcelain')) throw Error('Commit and review the working tree before publishing');
if (git('rev-parse', release.tag + '^{commit}') !== git('rev-parse', 'HEAD')) throw Error('Release tag must identify HEAD');
const remoteTag = git('ls-remote', 'origin', 'refs/tags/' + release.tag + '^{}').split(/\s/)[0];
if (remoteTag !== git('rev-parse', 'HEAD')) throw Error('Push the annotated release tag before publishing');
const directory = path.join(root, 'releases', release.tag);
const report = JSON.parse(await fs.readFile(path.join(directory, 'package-report.json'), 'utf8'));
if (report.version !== release.version || !report.artifacts.length) throw Error('Build matching release packages first');
const sha256 = async file => { const hash = createHash('sha256'); for await (const block of createReadStream(file)) hash.update(block); return hash.digest('hex'); };
const uploads = [...report.artifacts, ...await Promise.all(['package-report.json', 'SHA256SUMS.txt', 'assemble-release-runtime.py'].map(async name => ({ name, bytes: (await fs.stat(path.join(directory, name))).size })))];
for (const row of uploads) {
  if (path.basename(row.name) !== row.name || row.bytes >= 2 ** 31) throw Error('Invalid release asset');
  const file = path.join(directory, row.name);
  if ((await fs.stat(file)).size !== row.bytes) throw Error('Asset size mismatch: ' + row.name);
  row.actualSha256 = await sha256(file);
  if (row.sha256 && row.actualSha256 !== row.sha256) throw Error('Asset checksum mismatch: ' + row.name);
}
// The existing OS credential helper supplies the secret only in process memory.
const credential = execFileSync('git', ['credential', 'fill'], { cwd: root, encoding: 'utf8', input: 'protocol=https\nhost=github.com\n\n', stdio: ['pipe', 'pipe', 'pipe'] });
const token = credential.split(/\r?\n/).find(line => line.startsWith('password='))?.slice(9);
if (!token) throw Error('Sign in to GitHub using the existing Git credential helper');
const headers = { authorization: 'Bearer ' + token, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'LumaFlow-release' };
const base = 'https://api.github.com/repos/' + repository;
async function api(route, method = 'GET', body) {
  const response = await fetch(base + route, { method, headers: { ...headers, 'content-type': 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(30000), ...(body ? { body: JSON.stringify(body) } : {}) });
  if (response.status === 204) return null;
  if (!response.ok) throw Error('GitHub request failed (HTTP ' + response.status + ')');
  return response.json();
}
const matching = (await api('/releases?per_page=100')).filter(row => row.tag_name === release.tag);
if (matching.length > 1) throw Error('Resolve duplicate release drafts before publishing');
const body = await fs.readFile(path.join(root, 'docs', release.version === '1.0.0' ? 'v1-release.md' : 'release-' + release.version + '.md'), 'utf8');
let draft = matching[0] || await api('/releases', 'POST', { tag_name: release.tag, name: 'LumaFlow ' + release.label, body, draft: true, prerelease: false });
if (!draft.draft) throw Error('This version is already published; create a new version');
await api('/releases/' + draft.id, 'PATCH', { body, name: 'LumaFlow ' + release.label, tag_name: release.tag, target_commitish: git('rev-parse', 'HEAD') });
let assets = await api('/releases/' + draft.id + '/assets?per_page=100');
for (const row of uploads) {
  const existing = assets.find(asset => asset.name === row.name);
  if (existing?.state === 'uploaded' && existing.size === row.bytes && existing.digest === 'sha256:' + row.actualSha256) continue;
  if (existing) await api('/releases/assets/' + existing.id, 'DELETE');
  const url = 'https://uploads.github.com/repos/' + repository + '/releases/' + draft.id + '/assets?name=' + encodeURIComponent(row.name);
  const response = await fetch(url, { method: 'POST', redirect: 'error', headers: { ...headers, 'content-type': 'application/octet-stream', 'content-length': String(row.bytes) }, body: createReadStream(path.join(directory, row.name)), duplex: 'half', signal: AbortSignal.timeout(30 * 60 * 1000) });
  if (!response.ok) throw Error('Asset upload failed (HTTP ' + response.status + '): ' + row.name);
  const asset = await response.json();
  if (asset.size !== row.bytes || asset.digest && asset.digest !== 'sha256:' + row.actualSha256) throw Error('Uploaded asset integrity mismatch');
  console.log('Uploaded ' + row.name);
}
assets = await api('/releases/' + draft.id + '/assets?per_page=100');
if (!uploads.every(row => assets.some(asset => asset.name === row.name && asset.state === 'uploaded' && asset.size === row.bytes))) throw Error('Release assets are incomplete');
if (process.argv.includes('--publish')) draft = await api('/releases/' + draft.id, 'PATCH', { draft: false, make_latest: 'true', tag_name: release.tag, target_commitish: git('rev-parse', 'HEAD') });
if (draft.tag_name !== release.tag) throw Error('Published release tag mismatch');
console.log(JSON.stringify({ status: 'PASS', draft: draft.draft, url: draft.html_url }));
