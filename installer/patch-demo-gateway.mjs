import fs from 'node:fs/promises';
import path from 'node:path';
const asar = await import(process.env.LUMAFLOW_ASAR_MODULE || '@electron/asar');
const stage = path.resolve(process.argv[2]);
const archive = path.join(stage, 'gateway/app/resources/app.asar');
const work = path.join(stage, 'gateway/.demo-build');
await fs.mkdir(work, { recursive: true });
asar.extractAll(archive, work);
const main = path.join(work, 'build/main.mjs');
let source = await fs.readFile(main, 'utf8');
function once(from, to) {
  if (source.split(from).length !== 2) throw new Error('Gateway build changed: ' + from);
  source = source.replace(from, to);
}
once('var DEFAULT_PORT = 31415;', 'var DEFAULT_PORT = 31435;');
once('app6.setName("FreeLLMAPI");', 'app6.setName("LumaFlow Demo Model Service");');
once('app6.setPath("userData", path7.join(app6.getPath("appData"), "FreeLLMAPI"));', 'app6.setPath("userData", path7.resolve(process.resourcesPath, "../../..", "data/gateway-profile"));');
// A bundled model service must not replace itself with an unrelated upstream desktop release.
once('return isAutoUpdateCheckEnabled();', 'return false;');
await fs.writeFile(main, source);
await asar.createPackageWithOptions(work, archive + '.new', { unpack: '**/*.{node,dll}' });
await fs.rename(archive + '.new', archive);
await fs.rm(work, { recursive: true });
console.log(JSON.stringify({ gatewayPort: 31435, isolatedProfile: true, upstreamAutoUpdates: false }));
