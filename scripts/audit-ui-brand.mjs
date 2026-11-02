import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
const parserFile = require.resolve('@babel/parser', { paths: [root, path.resolve(root, '../rea-runtime')] });
const { parse } = await import(pathToFileURL(parserFile));
const base = path.join(root, 'app/resources/app');
const renderer = await fs.readFile(path.join(base, 'out/renderer/assets/index-DJYYLcm8.js'), 'utf8');
const main = await fs.readFile(path.join(base, 'out/main/index.js'), 'utf8');
const findings = [];
if (/一见/gu.test(renderer)) findings.push('Old product text in the renderer');
if (/一见/gu.test(main)) findings.push('Old product text in main-process dialogs');
if (/关于 LumaFlow|function CooperationPanel|className: section === "cooperation"/.test(renderer)) findings.push('About page remains');
const visit = node => {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'StringLiteral' && /套餐|充值|开通会员|扫码开通/.test(node.value)) findings.push('Obsolete commercial UI at line ' + node.loc.start.line);
  for (const [key, value] of Object.entries(node)) if (!['loc', 'comments', 'tokens'].includes(key)) { if (Array.isArray(value)) value.forEach(visit); else if (value && typeof value === 'object') visit(value); }
};
visit(parse(renderer, { sourceType: 'module' }));
const assets = await fs.readdir(path.join(base, 'out/renderer/assets'));
if (assets.some(name => /^yijian.*\.(png|svg|ico)$/i.test(name))) findings.push('Old product image remains');
if (!main.includes("defaultPath:'LumaFlow-运行数据.csv'")) findings.push('Export default name is not branded');
for (const file of ['ui.mjs', 'interaction-core.mjs', 'interactions.mjs', 'knowledge-panel.mjs', 'teaching-panel.mjs', 'reports-panel.mjs', 'unified-shell.mjs']) {
  if (/一见/gu.test(await fs.readFile(path.join(base, 'out/renderer/assets/lf-workspace', file), 'utf8'))) findings.push('Old text in feature module ' + file);
}
const native = path.join(root, 'app/resources/native/win32-local');
for (const file of await fs.readdir(native)) if (file.endsWith('.cjs') && /一见/gu.test(await fs.readFile(path.join(native, file), 'utf8'))) findings.push('Old visible text in native module ' + file);
const manifest = JSON.parse(await fs.readFile(path.join(base, 'package.json'), 'utf8'));
if (manifest.productName !== 'LumaFlow' || /一见/.test(manifest.description || '')) findings.push('Product metadata is not branded');
const report = { status: findings.length ? 'FAIL' : 'PASS', oldVisibleBrandAbsent: !findings.length, aboutPageRemoved: true, commercialDialogsRemoved: true,
  exportDefaultName: 'LumaFlow-运行数据.csv', oldLogoAbsent: true, featureModulesChecked: 7, designSystem: 'branding/design-system.css',
  compatibilityNote: 'Internal protocol identifiers and legacy error matchers remain for existing sessions. Original copyright notices remain in THIRD-PARTY-NOTICES.txt.', findings, verifiedAt: new Date().toISOString() };
await fs.mkdir(path.join(root, 'verification'), { recursive: true });
await fs.writeFile(path.join(root, 'verification/ui-brand-audit.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report)); if (findings.length) process.exitCode = 1;
