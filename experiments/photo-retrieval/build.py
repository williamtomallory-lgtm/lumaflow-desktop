import json,re,csv,base64,sqlite3,zipfile,io
from pathlib import Path
import numpy as np,onnxruntime as ort
from tokenizers import Tokenizer
from PIL import Image
def tidy(t):return re.sub(r'\s+','',t).replace('：',':')
themes=[('落地灯','沙发旁|落地|放地上|沙发边','floor lamp beside a sofa'),('台灯','床头柜|书桌|台灯|桌面','table lamp on a bedside table'),('餐吊','饭桌|餐桌|餐厅|餐吊','pendant light over a dining table'),('吸顶灯','贴顶|吸顶|贴天花板|层高低','flush mount ceiling light'),('风扇灯','风扇|吹风','ceiling fan with light'),('过道灯','走廊|过道|玄关','hallway ceiling light'),('吊灯','吊灯|吊下来','hanging chandelier'),('中古','复古|中古|怀旧','vintage lamp'),('北欧','北欧|斯堪的纳维亚','scandinavian lighting'),('新中式','中式|东方','Chinese style lighting')]
tok=Tokenizer.from_file('tokenizer.json');tok.enable_padding();op=ort.SessionOptions();op.intra_op_num_threads=2;s=ort.InferenceSession('text.onnx',op)
e=tok.encode_batch(['a photo of a '+t[2] for t in themes]);tv=s.run(None,{'input_ids':np.array([a.ids for a in e],dtype='int64')})[0];tv/=np.linalg.norm(tv,axis=1,keepdims=True)
rows=[];z=zipfile.ZipFile('01-products.zip');extras={}
for n in z.namelist():
 if n.count('/')==2 and n.endswith('图片参数.txt'):extras[n.split('/')[1]]=(n,z.read(n).decode('utf-8-sig',errors='replace'))
db=sqlite3.connect('photo.sqlite');db.execute('drop table if exists items');db.execute('create table items(code primary key, model, category, material_lines, source, vector blob, photo blob, fresh_ocr, ocr_source)')
for r in csv.DictReader(open('dual-local-1187-index.csv',encoding='utf-8-sig')):
 c,m,k=[r[t] for t in ['商品编码','型号','分类']];j=json.loads(Path('assets',c+'.json').read_text()); texts=list(j['texts'].items())
 if c in extras:texts.insert(0,extras[c])
 p=Path('newocr',c+'.txt');fresh=p.read_text().split('\n',1) if p.exists() else ['',''];evidence=[]
 for n,t in texts+[(fresh[0],fresh[1])]:
  for l in t.splitlines():
   l=tidy(l)
   mat=re.match(r'^(?:主要)?(?:灯体|灯罩|灯身|主体)?材质[:=]?(.{1,48})$',l)
   if mat and not re.search('解析|真材实料|展示|说明如下',l) and l not in [a[0] for a in evidence]:evidence.append((l,n))
 vpath=Path('vectors',c+'.npy');v=np.load(vpath) if vpath.exists() else None
 img=Path('assets',c+'.jpg');imgbytes=img.read_bytes() if img.exists() else b''
 source=j.get('part','')+'/'+j.get('photo','') if imgbytes else ''
 db.execute('insert into items values(?,?,?,?,?,?,?,?,?)',(c,m,k,json.dumps(evidence,ensure_ascii=False),source,v.tobytes() if v is not None else None,imgbytes,fresh[1],fresh[0]))
 if not imgbytes or v is None:continue
 im=Image.open(io.BytesIO(imgbytes));im.thumbnail((256,256));buf=io.BytesIO();im.save(buf,format='WEBP',quality=65)
 rows.append(dict(c=c,m=m,k=k,e=[a[0] for a in evidence],p=base64.b64encode(buf.getvalue()).decode(),v=(v@tv.T).round(4).tolist()))
db.commit()
html=Path('template.html').read_text().replace('/*DATA*/',json.dumps(rows,ensure_ascii=False).replace('<','\\u003c')).replace('/*THEMES*/',json.dumps(themes,ensure_ascii=False));Path('Tianzhao-Photo-Guide.html').write_text(html)
print('total/images/vector/material/ocr',db.execute("select count(*),sum(length(photo)>0),count(vector),sum(material_lines!='[]'),sum(fresh_ocr!='') from items").fetchone())
for x in rows:
 if '吊灯' in x['k'] and any('玻璃' in t for t in x['e']): print(x['c'],x['m'],x['k'],x['e'][:2]);break
