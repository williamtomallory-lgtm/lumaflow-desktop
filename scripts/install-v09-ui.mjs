import fs from 'node:fs/promises';
import path from 'node:path';
import release from '../release.mjs';

// Also used by the full build; applies only reviewed desktop UI and release metadata.
export async function installV09UI(root, unpacked) {
  const assets = path.join(unpacked, 'out/renderer/assets');
  for (const name of ['ui.mjs', 'unified-shell.mjs', 'reception-console.mjs', 'knowledge-panel.mjs', 'message-workspace.mjs', 'teaching-panel.mjs', 'runtime-log-panel.mjs']) {
    await fs.copyFile(path.join(root, 'client', name), path.join(assets, 'lf-workspace', name));
  }
  await fs.copyFile(path.join(root, 'release.mjs'), path.join(assets, 'release.mjs'));
  await fs.copyFile(path.join(root, 'branding/v09-polish.css'), path.join(assets, 'lumaflow-v09.css'));
  const htmlPath = path.join(unpacked, 'out/renderer/index.html');
  let html = await fs.readFile(htmlPath, 'utf8');
  html = html.replace(/<link rel="stylesheet" href="\.\/assets\/lumaflow-v09\.css">/g, '');
  await fs.writeFile(htmlPath, html.replace('</head>', '<link rel="stylesheet" href="./assets/lumaflow-v09.css"></head>'));
  const manifestPath = path.join(unpacked, 'package.json');
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  manifest.version = release.version;
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2));
  const mainPath = path.join(unpacked, 'out/main/index.js');
  const main = await fs.readFile(mainPath, 'utf8');
  const anchor = /release: \{"product":"LumaFlow","version":"[^"\r\n]+","label":"[^"\r\n]+","tag":"[^"\r\n]+","repository":"[^"\r\n]+","releasePage":"[^"\r\n]+"\}/g;
  if ([...main.matchAll(anchor)].length !== 1) throw new Error('Expected one desktop release declaration; no main-process patch applied.');
  await fs.writeFile(mainPath, main.replace(anchor, 'release: ' + JSON.stringify(release)));
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const root = path.resolve(import.meta.dirname, '..');
  await installV09UI(root, path.join(root, 'app/resources/app'));
  console.log('LumaFlow V0.9 desktop UI installed locally.');
}
