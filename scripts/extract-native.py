"""Read pkg STORE_CONTENT from the user's installed binary without executing it."""
from pathlib import Path
import argparse
import hashlib
import json
import os
import re

root = Path(__file__).resolve().parent.parent
original = Path(os.environ.get('YIJIAN_ORIGINAL_DIR', str(Path(os.environ.get('LOCALAPPDATA', '')) / 'Programs/yijian-electron')))
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--source', type=Path, default=original / 'resources/native/win32/YiJianNativeBridge.exe')
parser.add_argument('--output', type=Path, default=root / 'verification/native-bridge-source')
args = parser.parse_args()
output = args.output.resolve()
binary = args.source.read_bytes()

def declared_number(name):
    match = re.search(rb'var\s+' + name.encode() + rb"\s*=\s*'(\d+)\s*'", binary)
    if not match:
        raise RuntimeError('Missing pkg declaration: ' + name)
    return int(match[1])

payload_offset = declared_number('PAYLOAD_POSITION')
payload_size = declared_number('PAYLOAD_SIZE')
prelude_offset = declared_number('PRELUDE_POSITION')
prelude_size = declared_number('PRELUDE_SIZE')
if payload_offset + payload_size != prelude_offset:
    raise RuntimeError('Unexpected pkg payload boundary')
prelude = binary[prelude_offset:prelude_offset + prelude_size].decode('utf-8')
vfs, _ = json.JSONDecoder().raw_decode(prelude[prelude.index('{"C:'):])
prepared = []
for name, entries in vfs.items():
    normalized = name.replace('\\', '/').replace('//', '/')
    if '/native/windows/' not in normalized or not normalized.endswith('.cjs'):
        continue
    relative = normalized.split('/native/windows/', 1)[1]
    if '/' in relative or relative in {'.', '..'} or '1' not in entries:
        continue
    position, size = entries['1']
    if position < 0 or size < 0 or position + size > payload_size:
        raise RuntimeError('Invalid STORE_CONTENT range')
    content = binary[payload_offset + position:payload_offset + position + size]
    content.decode('utf-8')
    destination = output / relative
    if destination.exists() and destination.read_bytes() != content:
        raise RuntimeError('Refusing to overwrite different evidence: ' + relative)
    prepared.append((destination, content))
if not prepared:
    raise RuntimeError('No native bridge sources found')
output.mkdir(parents=True, exist_ok=True)
for destination, content in prepared:
    destination.write_bytes(content)
manifest = {'source_sha256': hashlib.sha256(binary).hexdigest(), 'files': [
    {'path': destination.name, 'bytes': len(content), 'sha256': hashlib.sha256(content).hexdigest()}
    for destination, content in prepared]}
(output / 'manifest.json').write_text(json.dumps(manifest, indent=2), encoding='utf-8')
print(json.dumps({'source_sha256': manifest['source_sha256'], 'files': len(prepared)}))
