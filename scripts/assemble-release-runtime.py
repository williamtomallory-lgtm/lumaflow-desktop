"""Verify and join the V1.0 runtime parts downloaded from the private release."""
import argparse
import hashlib
import json
import os
from pathlib import Path

parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('directory',type=Path,help='Folder containing package-report.json and all runtime parts')
args=parser.parse_args()
directory=args.directory.resolve()
report=json.loads((directory/'package-report.json').read_text(encoding='utf8'))
for artifact in report.get('reconstructedArtifacts',[]):
    name=artifact['name'];assert Path(name).name==name
    target=directory/name;temporary=target.with_name(name+'.assembling')
    parts=sorted((row for row in report['artifacts'] if row.get('partOf')==name),key=lambda row:row['partIndex'])
    assert parts and [row['partIndex'] for row in parts]==list(range(1,len(parts)+1))
    combined=hashlib.sha256();total=0
    with temporary.open('wb') as output:
        for row in parts:
            assert Path(row['name']).name==row['name']
            checksum=hashlib.sha256();size=0
            with (directory/row['name']).open('rb') as source:
                while block:=source.read(1024*1024):
                    checksum.update(block);combined.update(block);output.write(block);size+=len(block);total+=len(block)
            assert size==row['bytes'] and checksum.hexdigest()==row['sha256'],'Runtime part checksum mismatch'
    assert total==artifact['bytes'] and combined.hexdigest()==artifact['sha256'],'Combined runtime checksum mismatch'
    os.replace(temporary,target)
    print(json.dumps({'assembled':name,'bytes':total,'sha256':combined.hexdigest()}))
