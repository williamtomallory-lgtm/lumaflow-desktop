"""Resolve a selected quote row and project its original layout into a clean order."""
import hashlib
import io
import re
from copy import copy
from pathlib import Path

from openpyxl import Workbook, load_workbook
from openpyxl.drawing.image import Image
from openpyxl.utils import get_column_letter

LABELS = dict(model="型号|产品型号", spec="规格|尺寸", qty="数量|订购数量",
              price="单价|采购单价", amount="金额|小计", pic="图片|产品图片",
              place="使用位置", color="颜色", material="材质", power="功率", light="光源",
              note="备注", vendor="供应商|厂家")
HEADER_LABELS = set("客户称呼 客户电话 项目名称 所在地 销售 联系方式 监督投诉 联系地址 交货日期 定单号 订单号 日期".split())
VENDORS = set("嘉帝 尚臣 立民 古高尔 千灯汇 吉朗达".split())

def layout(sheet):
    for row in sheet.iter_rows(max_row=min(40,sheet.max_row),max_col=min(48,sheet.max_column)):
        fields = {}
        for cell in row:
            label = re.split(r"[（(]",re.sub(r"\s+","",str(cell.value)))[0]
            for key,names in LABELS.items():
                if label in names.split("|"):
                    if key in fields:
                        raise ValueError("表头字段重复，请核对 "+sheet.title)
                    fields[key]=cell.column
        if {"model","qty","price","amount"} <= fields.keys():
            return row[0].row,fields
    return None

def catalog(folder):
    items={}
    for path in sorted(Path(folder).glob("*.xlsx")):
        if path.name.startswith("~$"): continue
        raw=path.read_bytes()
        digest=hashlib.sha256(raw).hexdigest()
        book=load_workbook(io.BytesIO(raw),data_only=True)
        for sheet in book:
            config=layout(sheet)
            if not config: continue
            header,fields=config
            images={(p.anchor._from.row+1,p.anchor._from.col+1):p._data() for p in sheet._images}
            for r in range(header+1,sheet.max_row+1):
                vals={k:sheet.cell(r,col).value for k,col in fields.items()}
                if not vals['model'] or not vals.get('spec') or not isinstance(vals['price'],(float,int)):continue
                options=[]
                for col in range(1,min(48,sheet.max_column)+1):
                    title=sheet.cell(header,col).value
                    value=sheet.cell(r,col).value
                    if title in ('米思灯','美图') and isinstance(value,(float,int)):options.append((title,value))
                    elif value in VENDORS or (col==fields.get('vendor') and isinstance(value,str)):options.append((value,None))
                for vendor,cost in options or [('供货方待确认',None)]:
                    ident=hashlib.sha256(str((path.name,digest,sheet.title,r,vendor)).encode()).hexdigest()[:24]
                    items[ident]={**dict.fromkeys(LABELS),**vals,"vendor":vendor,"cost":cost,"pic":images.get((r,fields.get('pic'))),
                                  "path":path,"digest":digest,"sheet":sheet.title,"row":r,"source":f"{path.name} / {sheet.title} / 第{r}行"}
    return items

def render(item,n,purchase=False):
    if not isinstance(n,int) or not 1<=n<=9999:raise ValueError("数量不合法")
    path=item['path']
    raw=path.read_bytes()
    if hashlib.sha256(raw).hexdigest()!=item['digest']:raise ValueError("来源 Excel 已更新，请重新加载")
    if purchase:
        if item['vendor']=='供货方待确认':raise ValueError("供货方待确认")
        path=path.parent/'templates'/(item['vendor']+'.xlsx')
        raw=path.read_bytes()
    book=load_workbook(io.BytesIO(raw))
    if purchase:
        candidates=[s for s in book if layout(s)]
        if len(candidates)!=1:raise ValueError("采购模板需要一个可识别的明细页")
        sheet=candidates[0]
    else:sheet=book[item['sheet']]
    head,fields=layout(sheet)
    source=head+1 if purchase else item['row']
    last=fields.get('note',max(fields.values()))
    if last<max(fields[k] for k in ('qty','model','price','amount')):raise ValueError("需核对打印区域")
    total=next((r for r in range(source+1,sheet.max_row+1) if any(re.search('合算|合计|总计',str(sheet.cell(r,c).value)) for c in range(1,last+1))),None)
    if total is None:raise ValueError("未识别合计行，请核对模板")
    out=Workbook();s=out.active;s.title=sheet.title
    line=head+1;end=head+2
    mapping={**{r:r for r in range(1,head+1)},source:line,total:end}
    for old,new in mapping.items():
        s.row_dimensions[new].height=sheet.row_dimensions[old].height
        for c in range(1,last+1):
            a=sheet.cell(old,c);b=s.cell(new,c)
            for k in ('font','alignment','border','fill','number_format'):setattr(b,k,copy(getattr(a,k)))
            if old==head or (old<head and (str(a.value).strip() in HEADER_LABELS or (old==1 and a.value in ('销售订单','销售定单','报价单','采购单','采购订单')))):b.value=a.value
            if old==total and isinstance(a.value,str) and re.fullmatch(r'(合计|合算|总计)([（(]元[）)])?',a.value.strip()):b.value=a.value
    for c in range(1,last+1):
        dim=next((d for d in sheet.column_dimensions.values() if d.min<=c<=d.max),None)
        if dim:s.column_dimensions[get_column_letter(c)].width=dim.width
    for m in sheet.merged_cells.ranges:
        if m.max_col<=last and (m.max_row<=head or m.min_row==m.max_row==total):
            s.merge_cells(start_row=mapping[m.min_row],end_row=mapping[m.max_row],start_column=m.min_col,end_column=m.max_col)
    for key,col in fields.items():
        if col<=last and key in ('model','spec','material','place','color','power','light','vendor'):s.cell(line,col).value=item.get(key)
    qty=s.cell(line,fields['qty']);qty.value=n
    price=s.cell(line,fields['price']);price.value=item['cost'] if purchase else item['price']
    amount=s.cell(line,fields['amount']);amount.value=f'=IF(ISNUMBER({price.coordinate}),{qty.coordinate}*{price.coordinate},"")'
    s.cell(end,fields['amount']).value=f'=IF(ISNUMBER({amount.coordinate}),{amount.coordinate},"")'
    if item['pic'] and 'pic' in fields:
        image=Image(io.BytesIO(item['pic']));factor=min(1,110/image.width,85/image.height);image.width*=factor;image.height*=factor
        s.add_image(image,s.cell(line,fields['pic']).coordinate)
    s.print_area=f'A1:{get_column_letter(last)}{end}';s.sheet_properties.pageSetUpPr.fitToPage=True
    s.page_setup.orientation='landscape';s.page_setup.paperSize=s.PAPERSIZE_A4;s.page_setup.fitToWidth=s.page_setup.fitToHeight=1
    buf=io.BytesIO();out.save(buf);return buf.getvalue()
