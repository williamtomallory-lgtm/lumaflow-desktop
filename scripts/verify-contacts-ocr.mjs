import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const root=path.resolve(import.meta.dirname,'..'),require=createRequire(import.meta.url),bridgeRequire=createRequire(path.join(root,'app/resources/app/package.json'));
const {PNG}=bridgeRequire('pngjs'),{rowsFromOCR}=require('../client/native-wechat/contacts-ocr.cjs');
const ps=require('../app/resources/native/win32-local/powershell-source.cjs'),directory=await fs.mkdtemp(path.join(root,'verification/contacts-ocr-'));
const file=path.join(directory,'fixture.ps1'),picture=path.join(directory,'fixture.png'),result=path.join(directory,'result.json');
const fixture=`
$bitmap=New-Object Drawing.Bitmap 360,600
$graphics=[Drawing.Graphics]::FromImage($bitmap)
$graphics.Clear([Drawing.Color]::FromArgb(238,238,238))
$font=New-Object Drawing.Font 'Microsoft YaHei',15
$small=New-Object Drawing.Font 'Microsoft YaHei',11
$names=@('合成客户甲','合成项目群','Synthetic Client')
for($i=0;$i -lt 3;$i++){
    $y=60+$i*110
    $graphics.FillRectangle([Drawing.Brushes]::LightGreen,15,$y,48,48)
    $graphics.DrawString($names[$i],$font,[Drawing.Brushes]::Black,82,$y)
    $graphics.DrawString('preview text',$small,[Drawing.Brushes]::DarkGray,82,($y+32))
}
$bitmap.Save('${picture.replaceAll("'","''")}',[Drawing.Imaging.ImageFormat]::Png)
$graphics.Dispose();$bitmap.Dispose();$font.Dispose();$small.Dispose()
$ocr=Test-NumericUnreadOCR ([Convert]::ToBase64String([IO.File]::ReadAllBytes('${picture.replaceAll("'","''")}'))) -includeLayout
$ocr | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath '${result.replaceAll("'","''")}' -Encoding UTF8
`;
await fs.writeFile(file,'\uFEFF'+ps.slice(0,ps.lastIndexOf('if ($Persistent) {'))+fixture);
await promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-STA','-ExecutionPolicy','Bypass','-File',file],{windowsHide:true,timeout:20000});
const ocr=JSON.parse((await fs.readFile(result,'utf8')).replace(/^\uFEFF/,'')),rows=rowsFromOCR(PNG.sync.read(await fs.readFile(picture)),ocr.Lines);
assert(rows.some(x=>x.title==='合成客户甲'));assert(rows.some(x=>x.title.includes('群')));assert(rows.some(x=>x.title.includes('Synthetic')));assert.equal(rows.length,3);assert(rows.every(x=>x.rect.height<.2&&x.type==='unknown'));assert(ocr.Text.length>12);assert(rows[0].rect.y<.1&&rows[1].rect.y>.2&&rows[2].rect.y>.4);
console.log('PASS: real Windows OCR reads Chinese and Latin synthetic contact names and resolves three separate row hit regions without a model or WeChat interaction.');
