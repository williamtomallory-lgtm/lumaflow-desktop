from pathlib import Path
import json,zipfile,io
from PIL import Image
z=zipfile.ZipFile('01-products.zip')
for p in Path('assets').glob('*.json'):
 d=json.loads(p.read_text());c=p.stem
 if 'photo' in d:continue
 match=sorted([n for n in z.namelist() if n.startswith('按商品编码/'+c+'/') and n.endswith('商品主图与标价.png')],key=len)
 if not match:continue
 n=match[0];im=Image.open(io.BytesIO(z.read(n))).convert('RGB');im.thumbnail((520,520));im.save('assets/'+c+'.jpg',quality=85);d.update(part='01-products.zip',photo=n);p.write_text(json.dumps(d,ensure_ascii=False))
Path('collection.done').touch()
