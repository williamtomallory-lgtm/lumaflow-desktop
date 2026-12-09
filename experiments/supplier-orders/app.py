"""Run: python app.py DIRECTORY_WITH_QUOTES"""
import hashlib
import io
import re
import sys
import json
import zipfile
from pathlib import Path
from html import escape
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, urlsplit
from openpyxl import load_workbook, Workbook
from openpyxl.drawing.image import Image
from openpyxl.styles import Font
from PIL import Image as PIL

def catalog(folder):
    items = {}
    for path in sorted(Path(folder).glob('*.xlsx')):
        book = load_workbook(path, data_only=True)
        for sheet in book:
            if str(sheet['B7'].value).strip() != '型号': continue
            pictures = {(p.anchor._from.row+1,p.anchor._from.col+1):p for p in sheet._images}
            for row in range(8,sheet.max_row+1):
                vals=[sheet.cell(row,i).value for i in range(1,17)]
                place,model,_,spec,material,color,power,light,_,price=vals[:10]
                if not model or not spec or not isinstance(price,(float,int)): continue
                for col in [13,14]:
                    vendor=sheet.cell(7,col).value
                    cost=vals[col-1]
                    if vendor in ('米思灯','美图') and isinstance(cost,(float,int)): pass
                    elif col==13 and isinstance(cost,str) and cost in ('嘉帝','尚臣','立民','古高尔','千灯汇','吉朗达'):
                        vendor,cost=cost,None
                    else: continue
                    item=dict(model=model,spec=spec,material=material,color=color,power=power,light=light,place=place,vendor=vendor,cost=cost,price=price)
                    item['source'] = path.name + ' / ' + sheet.title + ' / ' + str(row)
                    identifier=hashlib.sha256(json.dumps(item,ensure_ascii=False,sort_keys=True).encode()).hexdigest()[:24]
                    pic=pictures.get((row,3))
                    if pic:
                        if not hasattr(pic,'raw'): pic.raw=pic._data()
                        item['pic']=pic.raw
                    items[identifier]=item
    return items

def recommend(items,q):
    q=q.strip()
    if not q:return []
    tags=[x for x in ('玻璃','铜','铁艺','亚克力','橡胶木','木头','白色','暖光','三色','智能','风扇','书房','客厅','餐厅','胡桃木色','50cm','42寸') if x in q]
    rows=[]
    for ident,p in items.items():
        corpus=' '.join(str(p[k] or '') for k in ('model','spec','material','color','power','light','place'))
        if str(p['model']).lower() in q.lower() or tags and all(t in corpus for t in tags): rows.append((ident,p))
    return rows

def workbook(p,n,purchase,templates):
    template=templates/(p['vendor']+'.xlsx' if purchase else '客户报价.xlsx')
    w=load_workbook(template) if template.is_file() else Workbook()
    s=w.active;s.title='采购草稿' if purchase else '客户报价草稿'
    s['A1']=s.title;s['A2']='供应商：'+p['vendor'] if purchase else '按所选规格报价'
    fields=['型号','规格','材质','颜色','功率','光源','数量','单价（元）','金额（元）']
    unit=p['cost'] if purchase else p['price']
    for i,(h,v) in enumerate(zip(fields,[p[k] for k in ('model','spec','material','color','power','light')]+[n,unit,'=IF(ISNUMBER(H4),G4*H4,"")']),1):
        s.cell(3,i,h).font=Font(bold=True);s.cell(4,i).value=v
        s.column_dimensions[s.cell(3,i).column_letter].width=23
    if purchase: s['A7']=p['source']
    s['A6']='采购价待核' if unit is None else '历史报价，请核对有效期'
    if p.get('pic'):
        img=Image(io.BytesIO(p['pic']));scale=min(220/img.width,180/img.height);img.width*=scale;img.height*=scale;s.add_image(img,'A8')
    out=io.BytesIO();w.save(out);return out.getvalue()

def bundle(p,n,templates):
    if not 1<=n<=9999:raise ValueError('数量应为 1–9999')
    out=io.BytesIO()
    with zipfile.ZipFile(out,'w') as z:
        for buy,name in [(True,p['vendor']+'-采购草稿.xlsx'),(False,'客户报价草稿.xlsx')]:z.writestr(name,workbook(p,n,buy,templates))
    return out.getvalue()

class Handler(BaseHTTPRequestHandler):
    def send(self,data,kind,status=200):
        self.send_response(status);self.send_header('Content-Type',kind)
        if kind=='application/zip':self.send_header('Content-Disposition','attachment; filename="quotation.zip"')
        self.end_headers();self.wfile.write(data)
    def do_GET(self):
        url=urlsplit(self.path);args=parse_qs(url.query);q=args.get('q',[''])[0]
        if url.path.startswith('/pic/'):
            p=items.get(url.path[5:],{});raw=p.get('pic')
            if not raw:return self.send_error(404)
            return self.send(raw,PIL.open(io.BytesIO(raw)).get_format_mimetype())
        page='<meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><style>body{max-width:680px;margin:auto;padding:20px;font:17px/1.6 system-ui}article{border-top:1px solid #ccc;padding:15px}img{max-width:170px;max-height:150px}input,button{padding:8px}</style><h1>标品选灯开单</h1><form><input name=q placeholder="如：书房三色、玻璃、风扇" value="'+escape(q,quote=True)+'"><button>找灯</button></form>'
        selected=args.get('model',[''])[0]
        # Exact catalog aliases only. Never infer a vendor from a brand prefix.
        aliases={selected.upper(),selected.upper().removeprefix('TZ-')}
        if selected:
            page+='<h2>已选型号 '+escape(selected)+'</h2>'
            found=[(key,item) for key,item in items.items() if str(item['model']).strip().upper() in aliases]
            if not found: page+='当前供应商表没有该型号。请补充对应报价行后再开单。'
        else:
            found=recommend(items,q)
        if q and not found:page+='暂无满足条件且已配置供应商的款式。'
        for ident,p in found:
            page+='<article>'+('<img src="/pic/'+ident+'">' if p.get('pic') else '')+'<h3>'+escape(str(p['model']))+'</h3>'+escape(' · '.join(str(p[k] or '') for k in ('spec','material','color','light','vendor')))+f' · 来源 {escape(p["source"])} · 历史单价 ¥{p["price"]}<form method="post" action="/confirm"><input type=hidden name=id value="{ident}"><label>数量 <input type=number name=n value=1 min=1 max=9999 required></label><button>确认这款并生成两张单</button></form></article>'
        self.send(page.encode(),'text/html;charset=utf-8')
    def do_POST(self):
        if self.path!='/confirm':return self.send_error(404)
        try:
            size=int(self.headers.get('Content-Length','0'))
            if not 0<size<=2048:raise ValueError()
            args=parse_qs(self.rfile.read(size).decode());result=bundle(items[args['id'][0]],int(args['n'][0]),folder/'templates')
        except (KeyError,ValueError):return self.send_error(400)
        self.send(result,'application/zip')

if __name__=='__main__':
    folder=Path(sys.argv[1]);
    if not folder.is_dir(): sys.exit('供应商 Excel 目录不存在')
    items=catalog(folder)
    print(f'已加载 {len(items)} 个规格/供货组合：http://127.0.0.1:8770',flush=True)
    HTTPServer(('127.0.0.1',8770),Handler).serve_forever()
