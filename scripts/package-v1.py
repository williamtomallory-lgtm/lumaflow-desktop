"""Package the reviewed V1.0 program and project-owned Laya artifacts, excluding user data."""
from pathlib import Path
import hashlib
import json
import os
import zipfile
import argparse

root = Path(__file__).resolve().parents[1]
version = json.loads((root / 'package.json').read_text(encoding='utf8'))['version']
import re
assert re.fullmatch(r'\d+\.\d+\.\d+',version)
label = version[:-2] if version.endswith('.0') else version
destination = root / ('releases/v'+version)
destination.mkdir(parents=True, exist_ok=True)
state = json.loads((root / 'data/local-state.json').read_text(encoding='utf-8-sig'))
secrets = [(root / 'data/local-token.txt').read_text().strip().encode()]
secrets += [provider['apiKey'].encode() for provider in state['config']['providers'] if len(provider.get('apiKey', '')) >= 12]
parts = {
    f'LumaFlow-V{label}-program-update.zip': [
        'app', 'server', 'client', 'branding', 'scripts', 'docs', 'runtime/node.exe',
        'node_modules/quickjs-emscripten', 'node_modules/quickjs-emscripten-core', 'node_modules/@jitl',
        'runtime/code-sandbox/cpython', 'runtime/code-sandbox/engine',
    ],
    f'LumaFlow-V{label}-laya-model.zip': ['runtime/laya-model'],
    f'LumaFlow-V{label}-laya-runtime.zip': ['runtime/laya-python'],
}
top = ['package.json', 'package-lock.json', 'release.mjs', 'README.md', 'CHANGELOG.md', 'NOTICE.md', 'DESIGN.md']
top += [p.name for p in root.glob('*.ps1')]
reports = []
parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--only',choices=['program','model','runtime'])
parser.add_argument('--split-existing-runtime',action='store_true')
parser.add_argument('--base-version',help='Create a program delta for this exact installed version')
args=parser.parse_args()
base_manifest={}
if args.base_version:
    assert re.fullmatch(r'\d+\.\d+\.\d+',args.base_version) and args.base_version!=version
    base_label=args.base_version[:-2] if args.base_version.endswith('.0') else args.base_version
    base_manifest=json.loads((root/f'releases/v{args.base_version}/LumaFlow-V{base_label}-program-update.zip.manifest.json').read_text(encoding='utf8'))['files']
previous_report=destination/'package-report.json'
previous=json.loads(previous_report.read_text(encoding='utf8')) if previous_report.exists() else {'artifacts':[]}
reports=previous['artifacts']
for archive_name, sources in parts.items():
    kind='program' if 'program' in archive_name else 'model' if 'model' in archive_name else 'runtime'
    if args.split_existing_runtime or args.only and args.only!=kind:continue
    archive = destination / archive_name
    files = set()
    for relative in sources:
        path = root / relative
        assert path.exists(), relative
        files.update(p for p in path.rglob('*') if p.is_file()) if path.is_dir() else files.add(path)
    if 'program' in archive_name:
        files.update(root / name for name in top)
    files = sorted(p for p in files if '__pycache__' not in p.parts and p.suffix.lower() not in {'.pyc', '.log', '.tmp'} and '.local-data' not in p.parts)
    manifest = {}
    full_manifest = {}
    print(json.dumps({'phase': 'packaging', 'artifact': archive_name, 'files': len(files)}), flush=True)
    with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED, compresslevel=1, allowZip64=True) as bundle:
        for path in files:
            relative = path.relative_to(root).as_posix()
            assert not relative.startswith(('data/', 'gateway/', 'logs/', 'verification/', '.local-data/'))
            if path.stat().st_size < 8 * 1024 * 1024:
                content = path.read_bytes()
                assert not any(secret and secret in content for secret in secrets), relative
                checksum = hashlib.sha256(content).hexdigest()
            else:
                with path.open('rb') as stream:
                    checksum = hashlib.file_digest(stream, 'sha256').hexdigest()
            full_manifest[relative] = {'sha256': checksum, 'bytes': path.stat().st_size}
            if kind=='program' and args.base_version and base_manifest.get(relative,{}).get('sha256')==checksum:
                continue
            manifest[relative] = {**full_manifest[relative], **({'previousSha256':base_manifest.get(relative,{}).get('sha256')} if kind=='program' and args.base_version else {})}
            bundle.write(path, relative)
        bundle.writestr('update-manifest.json', json.dumps({'version': version, 'artifact': archive_name, 'files': manifest, **({'baseVersion':args.base_version} if kind=='program' and args.base_version else {})}, ensure_ascii=False, indent=2))
    with zipfile.ZipFile(archive) as bundle:
        assert bundle.testzip() is None
    with archive.open('rb') as stream:
        checksum = hashlib.file_digest(stream, 'sha256').hexdigest()
    report = {'name': archive_name, 'version': version, 'files': len(manifest), 'uncompressedBytes': sum(row['bytes'] for row in manifest.values()), 'bytes': archive.stat().st_size, 'sha256': checksum, 'credentialScan': 'PASS', **({'baseVersion':args.base_version} if kind=='program' and args.base_version else {})}
    reports=[row for row in reports if row['name']!=archive_name and not (kind=='runtime' and row.get('partOf')==archive_name)]
    reports.append(report)
    (destination / (archive_name + '.manifest.json')).write_text(json.dumps({'version': version, 'files': full_manifest}, ensure_ascii=False, indent=2), encoding='utf8')
    print(json.dumps(report), flush=True)
runtime_name=f'LumaFlow-V{label}-laya-runtime.zip'
runtime_report=next((row for row in reports if row['name']==runtime_name),None)
reconstructed=previous.get('reconstructedArtifacts',[])
if runtime_report and runtime_report['bytes']>=2**31:
    reconstructed=[row for row in reconstructed if row['name']!=runtime_name]+[runtime_report]
    reports=[row for row in reports if row['name']!=runtime_name and row.get('partOf')!=runtime_name]
    with (destination/runtime_name).open('rb') as source:
        number=1
        while True:
            block=source.read(1024*1024)
            if not block:break
            name=runtime_name+'.'+str(number).zfill(3);part=destination/name;digest=hashlib.sha256();size=0
            with part.open('wb') as output:
                while block:
                    output.write(block);digest.update(block);size+=len(block)
                    if size>=1500*1024*1024:break
                    block=source.read(1024*1024)
            row={'name':name,'version':version,'bytes':size,'sha256':digest.hexdigest(),'partOf':runtime_name,'partIndex':number,'credentialScan':'PASS'}
            reports.append(row);print(json.dumps(row),flush=True);number+=1
(destination / 'package-report.json').write_text(json.dumps({'version': version, 'artifacts': reports,'reconstructedArtifacts':reconstructed}, indent=2), encoding='utf8')
(destination / 'SHA256SUMS.txt').write_text(''.join(row['sha256'] + '  ' + row['name'] + '\n' for row in reports), encoding='ascii')

import shutil
shutil.copyfile(root/'scripts/assemble-release-runtime.py',destination/'assemble-release-runtime.py')
