"""Programmatic Chat tools. Read local inputs and return JSON, without running source code."""
import base64
import csv
import io
import json
import re
import runpy
import sys
import zipfile
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from xml.sax.saxutils import escape
sys.path.insert(0, str(Path(__file__).resolve().parent))
from chat_document import create_document, edit_document

checked_zip = runpy.run_path(str(Path(__file__).with_name("document-extract.py")))["checked_zip"]

MAX_ROWS = 20000
MAX_COLUMNS = 128
CENT = Decimal("0.01")
NUMBER = re.compile(r"[+-]?(?:\d+(?:\.\d+)?|\d{1,3}(?:,\d{3})+(?:\.\d+)?)")

def money(value):
    return str(value.quantize(CENT))

def number(value, row, column):
    text = str(value if value is not None else "").strip()
    if len(text) > 32 or not NUMBER.fullmatch(text):
        raise ValueError(f"第 {row} 行的第 {column + 1} 列不是可核算的数字，请检查空值、公式或货币符号。")
    return Decimal(text.replace(",", ""))

def sheet_rows(filename, options, heading_only):
    source = Path(filename)
    header = options.get("header", 1)
    if type(header) is not int or not 1 <= header <= 100:
        raise ValueError("表头行号需在 1 到 100 之间。")
    if source.suffix.lower() == ".csv":
        with source.open(encoding="utf-8-sig", newline="") as stream:
            rows = []
            for row in csv.reader(stream):
                if len(row) > MAX_COLUMNS or len(rows) >= MAX_ROWS:
                    raise ValueError("CSV 超过 2 万行或 128 列，请拆分后核算。")
                rows.append(row)
                if heading_only and len(rows) >= header:
                    break
        return ["CSV"], "CSV", rows
    if source.suffix.lower() != ".xlsx":
        raise ValueError("表格核算支持 XLSX 和 UTF-8 CSV。")
    import openpyxl
    with checked_zip(source):
        pass
    workbook = openpyxl.load_workbook(source, read_only=True, data_only=False, keep_links=False)
    try:
        sheet_name = options.get("sheet") or workbook.sheetnames[0]
        if sheet_name not in workbook.sheetnames:
            raise ValueError("工作表不存在。")
        sheet = workbook[sheet_name]
        if (sheet.max_row or 0) > MAX_ROWS or (sheet.max_column or 0) > MAX_COLUMNS:
            raise ValueError("工作表超过 2 万行或 128 列，请清理空白范围或拆分后核算。")
        rows = []
        for row in sheet.iter_rows(values_only=True, **({"max_row": header} if heading_only else {})):
            if len(rows) >= MAX_ROWS or len(row) > MAX_COLUMNS:
                raise ValueError("工作表超过 2 万行或 128 列，请拆分后核算。")
            rows.append(row)
        return workbook.sheetnames, sheet_name, rows
    finally:
        workbook.close()

def spreadsheet(filename, options, inspect):
    sheets, sheet, rows = sheet_rows(filename, options, inspect)
    header = options.get("header", 1)
    if len(rows) < header or not any(value is not None and str(value).strip() for value in rows[header - 1]):
        raise ValueError("所选行没有表头，请输入正确的表头行号。")
    labels = [str(value).strip() if value is not None else "" for value in rows[header - 1]]
    if inspect:
        return {"sheets": sheets, "sheet": sheet, "columns": [{"id": i, "title": title} for i, title in enumerate(labels) if title]}

    def column(name, required=False):
        value = options.get(name)
        if value is None and not required:
            return None
        if type(value) is not int or not 0 <= value < len(labels) or not labels[value]:
            raise ValueError("请重新选择核算列。")
        return value

    strategy = options.get("strategy")
    if strategy not in ("amount", "multiply"):
        raise ValueError("请选择核算方式。")
    amount = column("amount", True) if strategy == "amount" else None
    quantity = column("quantity", True) if amount is None else None
    unit = column("unit", True) if amount is None else None
    if quantity is not None and quantity == unit:
        raise ValueError("数量列和单价列需要不同。")
    group = column("group")
    status = column("status")
    include_value = options.get("include", "")
    if not isinstance(include_value, str) or len(include_value) > 200:
        raise ValueError("筛选值需在 200 字以内。")
    include = include_value.strip().casefold()
    if status is not None and not include:
        raise ValueError("请填写要纳入的状态值。")

    audit = []
    subtotals = {}
    skipped = 0
    for row_number, cells in enumerate(rows[header:], header + 1):
        if not any(value is not None and str(value).strip() for value in cells):
            continue
        def cell(index):
            return cells[index] if index < len(cells) else None
        if status is not None and str(cell(status) if cell(status) is not None else "").strip().casefold() != include:
            skipped += 1
            continue
        label = "全部"
        if group is not None:
            label = str(cell(group) if cell(group) is not None else "").strip()[:200] or "（空白）"
        left = number(cell(amount if amount is not None else quantity), row_number, amount if amount is not None else quantity)
        right = number(cell(unit), row_number, unit) if unit is not None else None
        unrounded = left if right is None else left * right
        if abs(unrounded) >= Decimal("1e13"):
            raise ValueError(f"第 {row_number} 行的金额超出支持范围。")
        value = unrounded.quantize(CENT, rounding=ROUND_HALF_UP)
        audit.append([row_number, label, str(left), str(right) if right is not None else "", value])
        subtotals[label] = subtotals.get(label, Decimal(0)) + value
    if not audit:
        raise ValueError("没有符合筛选条件的订单行。")
    total = sum(subtotals.values(), Decimal(0))
    if abs(total) >= Decimal("1e13") or any(abs(value) >= Decimal("1e13") for value in subtotals.values()):
        raise ValueError("汇总金额超出 Excel 可精确保存到分的范围，请分批核算。")
    groups = [{"label": label, "amount": money(value)} for label, value in subtotals.items()]
    return {"sheet": sheet, "total": money(total), "used": len(audit), "skipped": skipped, "groups": groups[:100],
            "groupCount": len(groups), "base64": result_workbook(sheet, subtotals, audit, skipped, total)}

def result_workbook(sheet, subtotals, values, skipped, total):
    from openpyxl import Workbook
    from openpyxl.styles import Font

    workbook = Workbook()
    summary = workbook.active
    summary.title = "核算汇总"
    detail = workbook.create_sheet("逐行核算")
    def append(target, values):
        target.append(values)
        for cell in target[target.max_row]:
            if isinstance(cell.value, str):
                cell.data_type = "s"
            if isinstance(cell.value, Decimal):
                cell.number_format = "0.00"
    append(summary, ["分组", "核算金额"])
    for label, value in subtotals.items():
        append(summary, [label, value])
    append(summary, ["合计", total])
    append(summary, ["来源工作表", sheet])
    append(summary, ["纳入行数", len(values)])
    append(summary, ["按状态排除行数", skipped])
    append(summary, ["舍入方式", "逐行保留两位，小数第三位四舍五入"])
    append(detail, ["原表行号", "分组", "原金额或数量", "单价", "纳入金额"])
    for row in values:
        append(detail, row)
    for target in (summary, detail):
        target.freeze_panes = "A2"
        for cell in target[1]:
            cell.font = Font(bold=True)
        target.column_dimensions["A"].width = 28
        target.column_dimensions["B"].width = 27
    for letter in "CDE":
        detail.column_dimensions[letter].width = 18
    detail.auto_filter.ref = detail.dimensions
    stream = io.BytesIO()
    workbook.save(stream)
    return base64.b64encode(stream.getvalue()).decode("ascii")

def word_document(title, text):
    def paragraph(value, kind):
        clean = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]", "", value)
        appearance = '<w:b/><w:sz w:val="34"/>' if kind == "title" else '<w:b/><w:sz w:val="26"/>' if kind == "heading" else ''
        return f'<w:p><w:r><w:rPr>{appearance}</w:rPr><w:t xml:space="preserve">{escape(clean)}</w:t></w:r></w:p>'
    rows = [paragraph(title, "title")]
    for line in text.splitlines():
        heading = re.match(r"^#{1,6}\s+(.+)", line)
        rows.append(paragraph(heading.group(1) if heading else line, "heading" if heading else "body"))
    body = "".join(rows)
    word = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
    office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument"
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
        archive.writestr("_rels/.rels", f'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{office}" Target="word/document.xml"/></Relationships>')
        archive.writestr("word/document.xml", f'<w:document xmlns:w="{word}"><w:body>{body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr></w:body></w:document>')
    return {"base64": base64.b64encode(stream.getvalue()).decode("ascii")}

def run():
    command = sys.argv[1]
    body = json.load(sys.stdin)
    if command in ("inspect", "calculate"):
        return spreadsheet(sys.argv[2], body, command == "inspect")
    if command == "create-document":
        return create_document(body)
    if command == "sales-order":
        from sales_order import create_order
        return create_order(body)
    if command == "edit-document":
        return edit_document(sys.argv[2], body, checked_zip)
    if command == "word":
        return word_document(body["title"], body["text"])
    if command == "python":
        try:
            compile(body["text"], "code.py", "exec")
            return {"valid": True}
        except SyntaxError as failure:
            return {"valid": False, "detail": f"第 {failure.lineno} 行，第 {failure.offset} 列：{failure.msg}"}
    raise ValueError("不支持此工具。")

if __name__ == "__main__":
    try:
        print(json.dumps({"ok": True, "result": run()}, ensure_ascii=False))
    except ImportError:
        print(json.dumps({"ok": False, "error": "缺少本机文档组件，请安装 Chat 文档依赖。"}, ensure_ascii=False))
    except (ValueError, OSError, zipfile.BadZipFile, csv.Error, ArithmeticError) as failure:
        print(json.dumps({"ok": False, "error": str(failure)}, ensure_ascii=False))
