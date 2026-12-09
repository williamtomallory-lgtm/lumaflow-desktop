"""Index matching sales order lines in the local data directory; never copy customer details."""
import argparse
import hashlib
import json
import posixpath
import re
import unicodedata
from collections import defaultdict, Counter
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import BadZipFile, ZipFile

def normalized(text):
    return unicodedata.normalize("NFKC", str(text or "")).strip().upper().replace("－", "-").replace("–", "-")

def specification(text):
    s = normalized(text).lower().replace("×", "*").replace("✕", "*")
    s = re.sub(r"(?<=\d)\s*[xX]\s*(?=\d)", "*", s)
    s = re.sub(r"直径|[φΦø]|(?<![a-z])d(?=\d)", "直径", s)
    s = re.sub(r"毫米|mm\b", "", s)
    s = re.sub(r"\s+", "", s).replace("天猫精灵", "天猫").replace("无极+天猫","无极天猫")
    s = re.sub(r"^led(?=三色|3色|无极|天猫)", "", s).replace("三色变光","三色").replace("3色","三色")
    s = re.sub(r"(?<=\*)[h高](?=\d)", "", s)
    s = re.sub(r"^(半吸|吸顶)款?-?", r"\1", s)
    s = re.sub(r"^圆-?(?=直径)", "", s)
    shape = re.fullmatch(r"(正方|长方)-?(\d+)\*(\d+)(\*\d+)?", s)
    if shape and ((shape[2] == shape[3]) == (shape[1] == "正方")):
        s = s[len(shape[1]):].lstrip("-")
    return s

def catalog(files):
    by_alias = defaultdict(list)
    for f in files:
        data = json.loads(f.read_text("utf-8-sig"))
        for p in data.get("products", []):
            model = normalized(p.get("model"))
            if not model: continue
            for alias in {model, model.removeprefix("TZ-")}:
                if re.search(r"[A-Z]", alias) and re.search(r"\d", alias):
                    by_alias[alias].append(p)
    return by_alias

def workbook_sheets(path):
    with ZipFile(path) as book:
        ss = []
        if "xl/sharedStrings.xml" in book.namelist():
            ss = ["".join(t.text or "" for t in i.findall(".//{*}t")) for i in ET.fromstring(book.read("xl/sharedStrings.xml"))]
        wb = ET.fromstring(book.read("xl/workbook.xml"))
        links = {r.get("Id"):r.get("Target") for r in ET.fromstring(book.read("xl/_rels/workbook.xml.rels"))}
        for sheet in wb.findall(".//{*}sheet"):
            if sheet.get("state","visible") != "visible": continue
            location = links[next(v for k,v in sheet.attrib.items() if k.endswith("}id"))]
            location = location.lstrip("/") if location.startswith("/") else posixpath.normpath(posixpath.join("xl",location))
            doc = ET.fromstring(book.read(location))
            rows = {}
            for row in doc.findall(".//{*}sheetData/{*}row"):
                values = {}
                for cell in row.findall("{*}c"):
                    if not len(cell): continue
                    value = cell.findtext("{*}v", "")
                    if cell.get("t") == "s" and value: value = ss[int(value)]
                    if cell.get("t") == "inlineStr": value = "".join(t.text or "" for t in cell.findall(".//{*}t"))
                    if value: values[re.match("[A-Z]+",cell.get("r")).group()] = value.strip()
                if values: rows[int(row.get("r"))] = values
            yield sheet.get("name"), rows

def number(text):
    try:
        n = Decimal(text.replace(",", "").strip())
        return n if n.is_finite() else Decimal(-1)
    except (InvalidOperation, AttributeError): return Decimal(-1)

def sale_rows(rows):
    head = next(((n,r) for n,r in rows.items() if n<30 and any("型号" in v for v in r.values()) and any("单价" in v for v in r.values())), None)
    if not head: return
    n, labels = head
    title = "".join(v for k,r in rows.items() if k<n for v in r.values())
    if not re.search("销售[定订]单|销货单|订货单", title) or re.search("取消|作废|退货",title): return
    cols = {key: next((c for c,v in labels.items() if key in v),None) for key in ("型号","规格","颜色","功率","光源","数量","单价","金额","备注")}
    if any(not cols[k] for k in ("型号","规格","数量","单价","金额")): return
    # An order-level discount cannot be assigned to individual lines.
    if any(re.search(r"优惠|折后|折扣|抹零|折让|\d(?:\.\d+)?折",v) for k,r in rows.items() if k>n for v in r.values()): return
    date_text = ""
    for k,r in rows.items():
        if k >= n: break
        for col,v in r.items():
            if v.strip(" ：:") == "日期":
                val = r.get(chr(ord(col)+1),"") if len(col)==1 else ""
                if re.fullmatch(r"4\d{4}(?:\.0+)?",val): date_text = (date(1899,12,30)+timedelta(days=int(float(val)))).isoformat()
                else:
                    d=re.fullmatch(r"(20\d\d)[年/.-](\d{1,2})[月/.-](\d{1,2})日?",val)
                    if d: date_text=date(*map(int,d.groups())).isoformat()
    line_sum = sum(number(r.get(cols["金额"], "")) for k,r in rows.items()
                   if k>n and r.get(cols["型号"]) and number(r.get(cols["数量"], ""))>0 and number(r.get(cols["单价"], ""))>0)
    for k,r in rows.items():
        if k>n and re.search("实收|实付|折实",r.get(cols["单价"],"")):
            paid = number(r.get(cols["金额"],""))
            if paid>=0 and paid!=line_sum: return
    for k,r in rows.items():
        if k<=n: continue
        values={key:r.get(col,"") for key,col in cols.items()}
        qty,price,total=[number(values[key]) for key in ("数量","单价","金额")]
        if not values["型号"] or not values["规格"] or qty<=0 or price<=0 or price>9999999 or abs(qty*price-total)>Decimal("0.01"): continue
        if any(w in values["备注"] for w in ("赠","退货","取消","折","特制","定制")): continue
        yield k, values, float(price), date_text

def option_axes(p):
    return p.get("specification_options") or ([{"name":"规格","values":p["specifications"]}] if p.get("specifications") else [])

def choices_for(p, row):
    # Style suffixes recorded in the size cell are still part of the configuration.
    spec = row["规格"]
    suffix = re.search(r"(常规款|升降款)$", spec)
    axes = option_axes(p)
    values=[]
    for axis in axes:
        name = axis["name"]
        if "颜色" in name: fields=[row["颜色"]]
        elif "功能" in name or "光色" in name: fields=[row["光源"],row["功率"], suffix[1] if suffix else ""]
        elif "功率" in name: fields=[row["功率"]]
        else: fields=[spec[:suffix.start()] if suffix and any(a["name"]=="功能" for a in axes) else spec]
        candidates = {specification(v) for v in fields if v}
        matches = [v for v in axis["values"] if specification(v) in candidates]
        if len(matches)!=1: return
        values.append(matches[0])
    if axes and any("规格" in a["name"] or "款式" in a["name"] or "尺寸" in a["name"] for a in axes):
        return values

def build(folder, files, output):
    aliases = catalog(files)
    pattern = re.compile(r"(?<![A-Z0-9-])(?:"+"|".join(re.escape(s) for s in sorted(aliases,key=len,reverse=True))+r")(?![A-Z0-9-])")
    stats=Counter(); records=defaultdict(dict); errors=[]
    for file in sorted(folder.rglob("*.xlsx")):
        stats["workbooks"]+=1
        if file.name.startswith("~$") or re.search("取消|作废|退货", file.name): continue
        try:
            for sheet,rows in workbook_sheets(file):
                for line, row, price, day in sale_rows(rows):
                    stats["eligible_lines"]+=1
                    ids = set(pattern.findall(normalized(row["型号"])))
                    if len(ids)!=1: continue
                    products = aliases[ids.pop()]
                    if len({normalized(p["model"]) for p in products})!=1: continue
                    stats["model_hits"]+=1
                    for p in products:
                        choices=choices_for(p,row)
                        if not choices: continue
                        code=p["product_code"]
                        identity=json.dumps([code,choices,price,day],ensure_ascii=False)
                        ref=hashlib.sha256(identity.encode()).hexdigest()[:20]
                        records[code][ref]={"id":ref,"model":p["model"],"choices":choices,"price":price,"date":day,
                            "spec":row["规格"],"color":row["颜色"],"function":row["光源"],"source":str(file.relative_to(folder)),"sheet":sheet,"row":line}
        except (OSError, ValueError, KeyError, ET.ParseError, BadZipFile) as e:
            errors.append((str(file.relative_to(folder)),type(e).__name__))
    data={code:list(items.values()) for code,items in records.items()}
    tmp=output.with_suffix(".tmp");tmp.write_text(json.dumps(data,ensure_ascii=False),encoding="utf8");tmp.replace(output)
    print(dict(stats),"codes",len(data),"records",sum(map(len,data.values())),"errors",len(errors))
    if errors: print(errors[:5])

if __name__=="__main__":
    ap=argparse.ArgumentParser();ap.add_argument("folder",type=Path);ap.add_argument("output",type=Path);ap.add_argument("catalogs",nargs="+",type=Path)
    args=ap.parse_args(); build(args.folder,args.catalogs,args.output)
