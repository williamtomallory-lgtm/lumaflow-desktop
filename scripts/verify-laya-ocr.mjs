import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { eligibleUnread } from '../server/wechat-routing.mjs';
const root = path.resolve(import.meta.dirname, '..'), require = createRequire(import.meta.url);
const { PNG } = createRequire(path.join(root, 'app/resources/app/package.json'))('pngjs');
const { rowsFromOCR } = require('../client/native-wechat/contacts-ocr.cjs');
const { collectLocalNavigation } = require('../client/native-wechat/local-navigation.cjs');
const ps = require('../app/resources/native/win32-local/powershell-source.cjs');
const directory = await fs.mkdtemp(path.join(root, 'verification/laya-ocr-'));
const file = path.join(directory, 'fixture.ps1'), picture = path.join(directory, 'fixture.png'), output = path.join(directory, 'result.json');
const quote = value => value.replaceAll("'", "''");
const fixture = `
$bitmap=New-Object Drawing.Bitmap 360,600
$graphics=[Drawing.Graphics]::FromImage($bitmap)
$graphics.Clear([Drawing.Color]::FromArgb(238,238,238))
$font=New-Object Drawing.Font 'Microsoft YaHei',15
$small=New-Object Drawing.Font 'Microsoft YaHei',11
$names=@('合成客户甲','Project Group','Customer Group')
$previews=@('请问这款灯有现货吗？','[有人@我] 请确认交期','项目今天正常进行')
for($i=0;$i -lt 3;$i++){
  $y=60+$i*130
  $graphics.FillRectangle([Drawing.Brushes]::LightGreen,15,$y,48,48)
  $graphics.DrawString($names[$i],$font,[Drawing.Brushes]::Black,82,$y)
  $graphics.DrawString($previews[$i],$small,[Drawing.Brushes]::DarkGray,82,($y+48))
}
$bitmap.Save('${quote(picture)}',[Drawing.Imaging.ImageFormat]::Png)
$graphics.Dispose();$bitmap.Dispose();$font.Dispose();$small.Dispose()
$ocr=Test-NumericUnreadOCR ([Convert]::ToBase64String([IO.File]::ReadAllBytes('${quote(picture)}'))) -includeLayout
$ocr | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath '${quote(output)}' -Encoding UTF8
`;
await fs.writeFile(file, '\uFEFF' + ps.slice(0, ps.lastIndexOf('if ($Persistent) {')) + fixture);
await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', file], { windowsHide: true, timeout: 20000 });
const ocr = JSON.parse((await fs.readFile(output, 'utf8')).replace(/^\uFEFF/, ''));
const rows = rowsFromOCR(PNG.sync.read(await fs.readFile(picture)), ocr.Lines);
assert.equal(rows.length, 3);
assert.match(rows.find(row => row.title === 'Project Group')?.preview_text || '', /@/);
const observation = await collectLocalNavigation({}, { x: 0, y: 0, width: 1, height: 1 },
  { visibleTargets: rows.map(row => ({ normalizedX: .1, normalizedY: row.rect.y + row.rect.height * .25 })) },
  { recognizeContactRows: async () => rows });
const known = [{ title: '合成客户甲', type: 'private' }, { title: 'Project Group', type: 'group' }, { title: 'Customer Group', type: 'group' }];
const candidates = eligibleUnread(observation.rows.map(row => ({ ...row, chat_type: known.find(item => item.title === row.title)?.type })),
  { reply_mode: 'all', group_reply_enabled: true, self_names: ['客服甲'] }, known);
assert.deepEqual(candidates.map(row => row.title), ['合成客户甲', 'Project Group']);
console.log('PASS: real Windows OCR preserves the group @ badge; the local path accepts the private chat and self-mentioned group, and excludes the ordinary group. Synthetic image only.');
