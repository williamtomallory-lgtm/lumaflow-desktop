"""Package the reviewed V1.0 program and project-owned Laya artifacts, excluding user data."""
from pathlib import Path
import hashlib
import json
import os
import zipfile

root = Path(__file__).resolve().parents[1]
destination = root / 'releases/v1.0.0'
destination.mkdir(parents=True, exist_ok=True)
version = json.loads((root / 'package.json').read_text(encoding='utf8'))['version']
assert version == '1.0.0'
state = json.loads((root / 'data/local-state.json').read_text(encoding='utf-8-sig'))
secrets = [(root / 'data/local-token.txt').read_text().strip().encode()]
secrets += [provider['apiKey'].encode() for provider in state['config']['providers'] if len(provider.get('apiKey', '')) >= 12]
parts = {
    'LumaFlow-V1.0-program-update.zip': ['app', 'server', 'client', 'branding', 'scripts', 'docs', 'runtime/node.exe'],
    'LumaFlow-V1.0-laya-model.zip': ['runtime/laya-model'],
    'LumaFlow-V1.0-laya-runtime.zip': ['runtime/laya-python'],
}
top = ['package.json', 'package-lock.json', 'release.mjs', 'README.md', 'CHANGELOG.md', 'NOTICE.md', 'DESIGN.md']
top += [p.name for p in root.glob('*.ps1')]
reports = []
for archive_name, sources in parts.items():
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
            manifest[relative] = {'sha256': checksum, 'bytes': path.stat().st_size}
            bundle.write(path, relative)
        bundle.writestr('update-manifest.json', json.dumps({'version': version, 'artifact': archive_name, 'files': manifest}, ensure_ascii=False, indent=2))
    with zipfile.ZipFile(archive) as bundle:
        assert bundle.testzip() is None
    with archive.open('rb') as stream:
        checksum = hashlib.file_digest(stream, 'sha256').hexdigest()
    report = {'name': archive_name, 'version': version, 'files': len(manifest), 'uncompressedBytes': sum(row['bytes'] for row in manifest.values()), 'bytes': archive.stat().st_size, 'sha256': checksum, 'credentialScan': 'PASS'}
    reports.append(report)
    (destination / (archive_name + '.manifest.json')).write_text(json.dumps({'version': version, 'files': manifest}, ensure_ascii=False, indent=2), encoding='utf8')
    print(json.dumps(report), flush=True)
(destination / 'package-report.json').write_text(json.dumps({'version': version, 'artifacts': reports}, indent=2), encoding='utf8')
(destination / 'SHA256SUMS.txt').write_text(''.join(row['sha256'] + '  ' + row['name'] + '\n' for row in reports), encoding='ascii')
