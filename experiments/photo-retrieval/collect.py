from pathlib import Path
import zipfile,subprocess,concurrent.futures,json,io
from PIL import Image,ImageOps
root=Path('assets');root.mkdir(exist_ok=True)
def collect(i):
 part='dual-local-1187-part-%02d.zip'%i;p=Path('part%02d.zip'%i)
 if not p.exists():subprocess.run(['curl','-fsSL','--retry','3','--max-time','180','https://github.com/williamtomallory-lgtm/lumaflow-sales-hub/releases/download/tianzhao-2hong-20261208/'+part,'-o',str(p)],check=True)
 with zipfile.ZipFile(p) as z:
  groups={}
  for n in z.namelist():groups.setdefault(n.split('/')[0],[]).append(n)
  for code,ns in groups.items():
   if not code.isalnum():continue
   photos=[n for n in ns if n.lower().endswith(('.jpg','.jpeg','.webp')) and any(t in n for t in ['主图','gallery-','详情图','detail-','配置'])]
   photos.sort(key=lambda n:(next((i for i,t in enumerate(['主图','gallery-','详情图','detail-','配置']) if t in n),9),n))
   texts=[n for n in ns if n.endswith(('图片参数.txt','商品详情.txt','产品信息.txt'))]
   rec={'part':part,'texts':{n:z.read(n).decode('utf-8-sig',errors='replace') for n in texts}}
   for n in photos:
    try:
     im=ImageOps.exif_transpose(Image.open(io.BytesIO(z.read(n)))).convert('RGB');im.thumbnail((520,520));im.save(root/(code+'.jpg'),quality=85);rec['photo']=n;break
    except OSError:continue
   (root/(code+'.json')).write_text(json.dumps(rec,ensure_ascii=False))
 p.unlink();print('finished',i,flush=True)
with concurrent.futures.ThreadPoolExecutor(4) as pool:list(pool.map(collect,range(1,25)))
