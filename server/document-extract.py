"""Local text extraction. Does not execute document macros or fetch resources."""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).with_name('chat-document-deps.zip')))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "runtime" / "chat-document-deps"))

MAX_CHARACTERS = 4_000_000
MAX_EXPANDED_BYTES = 100 * 1024 * 1024


def checked_zip(file_path: Path):
    archive = zipfile.ZipFile(file_path)
    entries = archive.infolist()
    if len(entries) > 20_000 or sum(item.file_size for item in entries) > MAX_EXPANDED_BYTES:
        archive.close()
        raise ValueError("Office文档解压后过大，未处理")
    return archive


def xml_root(archive, member):
    from defusedxml import ElementTree
    return ElementTree.fromstring(archive.read(member))


def paragraphs(root, paragraph_tag, text_tag):
    lines = []
    for paragraph in root.iter(paragraph_tag):
        value = "".join(node.text or "" for node in paragraph.iter(text_tag))
        if value.strip():
            lines.append(value)
    return lines


def extract_docx(file_path):
    w = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    with checked_zip(file_path) as archive:
        names = archive.namelist()
        if "word/document.xml" not in names:
            raise ValueError("不是有效的DOCX文档")
        members = ["word/document.xml"] + sorted(name for name in names if re.fullmatch(r"word/(?:header\d+|footer\d+|footnotes|endnotes)\.xml", name))
        sections = []
        for member in members:
            content = paragraphs(xml_root(archive, member), w + "p", w + "t")
            if content:
                sections.append("\n".join(content))
    return "\n\n".join(sections), {"method": "OOXML文本段落和表格", "limitations": ["图片、扫描内容和嵌入对象未做OCR"]}


def extract_pptx(file_path):
    a = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
    with checked_zip(file_path) as archive:
        names = archive.namelist()
        slides = sorted((name for name in names if re.fullmatch(r"ppt/slides/slide\d+\.xml", name)), key=lambda name: int(re.search(r"slide(\d+)\.xml", name).group(1)))
        if not slides:
            raise ValueError("PPTX没有可读取的幻灯片")
        # Follow presentation relationship order when available, rather than filename order.
        if "ppt/presentation.xml" in names and "ppt/_rels/presentation.xml.rels" in names:
            rels = {item.attrib.get("Id"): item.attrib.get("Target", "") for item in xml_root(archive, "ppt/_rels/presentation.xml.rels")}
            ordered = []
            r = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
            p = "{http://schemas.openxmlformats.org/presentationml/2006/main}sldId"
            for item in xml_root(archive, "ppt/presentation.xml").iter(p):
                target = rels.get(item.attrib.get(r), "")
                member = "ppt/" + target.lstrip("/")
                if target.startswith("/"):
                    member = target.lstrip("/")
                if member in slides:
                    ordered.append(member)
            if ordered:
                slides = ordered
        sections = []
        for index, member in enumerate(slides, 1):
            text = paragraphs(xml_root(archive, member), a + "p", a + "t")
            if text:
                sections.append(f"幻灯片 {index}\n" + "\n".join(text))
    return "\n\n".join(sections), {"method": "OOXML幻灯片文字和表格", "pages": len(slides), "limitations": ["图片、图表内嵌数据和扫描内容未做OCR", "演讲备注暂未提取"]}


def extract_xlsx(file_path):
    import openpyxl
    import posixpath
    from openpyxl.utils.cell import coordinate_to_tuple, range_boundaries
    ns = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
    # Excel can declare thousands of empty styled columns. Limit actual values, not the saved dimension.
    layouts = {}
    media_count = 0
    with checked_zip(file_path) as archive:
        media_count = sum(name.startswith("xl/media/") and not name.endswith("/") for name in archive.namelist())
        relationships = {item.attrib["Id"]: item.attrib["Target"] for item in xml_root(archive, "xl/_rels/workbook.xml.rels")}
        for sheet in xml_root(archive, "xl/workbook.xml").iter(ns + "sheet"):
            target = relationships[sheet.attrib["{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"]]
            member = target.lstrip("/") if target.startswith("/") else posixpath.normpath("xl/" + target)
            root = xml_root(archive, member)
            coordinates = [coordinate_to_tuple(cell.attrib["r"]) for cell in root.iter(ns + "c")
                           if cell.find(ns + "f") is not None or cell.find(ns + "v") is not None
                           or any(node.text for node in cell.iter(ns + "t"))]
            layouts[sheet.attrib["name"]] = {"rows": max((r for r, c in coordinates), default=0),
                "columns": max((c for r, c in coordinates), default=0), "cells": len(coordinates),
                "merges": [cell.attrib["ref"] for cell in root.iter(ns + "mergeCell")]}
    workbook = openpyxl.load_workbook(file_path, read_only=True, data_only=False, keep_links=False)
    cached = openpyxl.load_workbook(file_path, read_only=True, data_only=True, keep_links=False)
    sections = []
    chunks = []
    sheet_report = []
    count = 0
    formulas = 0
    try:
        for sheet in workbook:
            lines = []
            header_numbers = set()
            original_values = {}
            layout = layouts[sheet.title]
            if layout["rows"] > 100_000 or layout["columns"] > 2000:
                raise ValueError("工作表范围过大，请先删除空白范围或导出为CSV")
            if not layout["cells"]:
                sheet_report.append({"name": sheet.title, **layout, "nonempty_rows": 0})
                continue
            cached_rows = cached[sheet.title].iter_rows(max_row=layout["rows"], max_col=layout["columns"])
            for row_number, (row, saved_row) in enumerate(zip(sheet.iter_rows(max_row=layout["rows"], max_col=layout["columns"]), cached_rows), 1):
                values = []
                header_score = 0
                for cell, saved_cell in zip(row, saved_row):
                    if cell.value is None:
                        continue
                    count += 1
                    if count > 100_000:
                        raise ValueError("表格超过100000个非空单元格，请拆分后导入")
                    value = str(cell.value)
                    if re.match(r"^(?:型号|产品型号|规格型号|名称|产品名称|参数详情|功率|实测功率|规格|单价|价格|数量|金额|装箱|装箱数|色温|显指|显色指数|材质|图片|产品图片|外壳|成品|包装|电压|备注|使用位置|光源|序号|批发价)(?:[（(/\s]|$)", value.strip()):
                        header_score += 1
                    if cell.data_type == "f":
                        formulas += 1
                        value = "公式（未重算）: " + value + ("；文件保存的结果: " + str(saved_cell.value) if saved_cell.value is not None else "；文件无缓存结果")
                    values.append(f"{cell.coordinate}: {value}")
                    original_values[cell.coordinate] = value
                if values:
                    lines.append((row_number, " | ".join(values)))
                    if header_score >= 3:
                        header_numbers.add(row_number)
            if lines:
                first_header = min(header_numbers, default=1)
                header_lines = [line for number, line in lines if number in header_numbers or number < first_header and number <= 5]
                prefix = f"原始文件：{file_path.name}\n工作表：{sheet.title}\n表头及说明原文：\n" + "\n".join(header_lines)
                # Keep each source row together and repeat its sheet/header, so a price cannot drift to another product.
                for number, line in lines:
                    inherited = []
                    for merged in layout["merges"]:
                        c1, r1, c2, r2 = range_boundaries(merged)
                        if r1 < number <= r2:
                            anchor = merged.split(":")[0]
                            if anchor in original_values:
                                inherited.append(f"合并区域 {merged} 引用 {anchor} 原值：{original_values[anchor]}")
                    row_text = prefix + f"\n第 {number} 行原始单元格：\n" + line
                    if inherited:
                        row_text += "\n" + "\n".join(inherited)
                    chunks.append({"text": row_text, "sheet": sheet.title, "row": number})
                sections.append(f"工作表：{sheet.title}\n合并单元格：" + ", ".join(layout["merges"]) + "\n" + "\n".join(line for number, line in lines))
            sheet_report.append({"name": sheet.title, **layout, "nonempty_rows": len(lines)})
    finally:
        workbook.close()
        cached.close()
    return "\n\n".join(sections), {"method": "按实际非空范围读取全部工作表，保留单元格坐标、公式与缓存值", "cells": count,
        "sheets": sheet_report, "formulas": formulas, "embedded_images": media_count, "chunks": chunks,
        "limitations": ["公式不会重算；缓存值只代表源文件保存时的结果", "图片和嵌入对象保留在原工作簿，未进行OCR", "空白及合并单元格不自动填值"]}


def extract_pdf(file_path):
    from pypdf import PdfReader
    reader = PdfReader(file_path)
    if reader.is_encrypted:
        if not reader.decrypt(""):
            raise ValueError("PDF已加密，请先用你自己的密码解除加密再导入")
    if len(reader.pages) > 1000:
        raise ValueError("PDF超过1000页，请拆分后导入")
    sections = []
    count = 0
    for index, page in enumerate(reader.pages, 1):
        text = page.extract_text() or ""
        count += len(text)
        if count > MAX_CHARACTERS:
            raise ValueError("PDF可提取文字超过400万字符，请拆分后导入")
        if text.strip():
            sections.append(f"第 {index} 页\n{text}")
    return "\n\n".join(sections), {"method": "pypdf内嵌文字提取", "pages": len(reader.pages), "limitations": ["扫描PDF和图片内容未做OCR", "复杂表格的阅读顺序可能需要人工核对"]}


def extract_rtf(file_path):
    raw = file_path.read_bytes()
    if not raw.lstrip().startswith(b"{\\rtf"):
        raise ValueError("不是有效的RTF文档")
    source = raw.decode("latin1")
    skipped_destinations = {"fonttbl", "colortbl", "stylesheet", "info", "pict", "object", "objdata", "datastore", "themedata", "colorschememapping", "xmlnstbl", "listtable", "listoverridetable", "fldinst", "generator", "filetbl"}
    replacements = {"par": "\n", "line": "\n", "tab": "\t", "emdash": "—", "endash": "–", "bullet": "•", "lquote": "‘", "rquote": "’", "ldblquote": "“", "rdblquote": "”"}
    state = {"skip": False, "uc": 1, "encoding": "cp1252"}
    stack = []
    output = []
    encoded = bytearray()
    fallback = 0
    position = 0
    control_word = re.compile(r"\\([a-zA-Z]+)(-?\d+)? ?")

    def flush():
        if encoded:
            if not state["skip"]:
                try:
                    output.append(encoded.decode(state["encoding"], errors="strict"))
                except (UnicodeDecodeError, LookupError):
                    raise ValueError("RTF字符编码无法正确解码，请另存为UTF-8文本")
            encoded.clear()

    while position < len(source):
        char = source[position]
        if char in "{}":
            flush()
            if char == "{":
                stack.append(state.copy())
                if len(stack) > 1000:
                    raise ValueError("RTF分组嵌套过深")
            elif stack:
                state = stack.pop()
            else:
                raise ValueError("RTF分组结构无效")
            position += 1
            continue
        if char != "\\":
            position += 1
            if char in "\r\n":
                continue
            if fallback:
                fallback -= 1
                continue
            if not state["skip"]:
                encoded.append(ord(char))
            continue
        if position + 1 >= len(source):
            raise ValueError("RTF转义序列不完整")
        symbol = source[position + 1]
        if symbol == "'":
            hexadecimal = source[position + 2:position + 4]
            if len(hexadecimal) != 2 or not re.fullmatch(r"[a-fA-F0-9]{2}", hexadecimal):
                raise ValueError("RTF十六进制字符无效")
            if fallback:
                fallback -= 1
            elif not state["skip"]:
                encoded.append(int(hexadecimal, 16))
            position += 4
            continue
        flush()
        if symbol in "\\{}":
            if fallback:
                fallback -= 1
            elif not state["skip"]:
                output.append(symbol)
            position += 2
            continue
        if symbol == "*":
            state["skip"] = True
            position += 2
            continue
        if not symbol.isalpha():
            if not state["skip"] and not fallback:
                output.append({"~": "\u00a0", "_": "‑", "-": ""}.get(symbol, ""))
            elif fallback:
                fallback -= 1
            position += 2
            continue
        match = control_word.match(source, position)
        word, number = match.groups()
        position += len(match.group(0))
        if word in skipped_destinations:
            state["skip"] = True
        elif word == "bin":
            amount = int(number or "0")
            if amount < 0 or position + amount > len(source):
                raise ValueError("RTF二进制块长度无效")
            position += amount
        elif word == "ansicpg" and number:
            state["encoding"] = "cp" + number
        elif word == "uc" and number:
            state["uc"] = max(0, min(16, int(number)))
        elif word == "u" and number:
            if not state["skip"]:
                output.append(chr(int(number) & 0xFFFF))
            fallback = state["uc"]
        elif word in replacements and not state["skip"]:
            output.append(replacements[word])
    flush()
    if stack:
        raise ValueError("RTF分组结构不完整")
    text = "".join(output).encode("utf-16-le", errors="surrogatepass").decode("utf-16-le", errors="replace")
    return text, {"method": "本地RTF文字与Unicode控制符解析", "limitations": ["图片、嵌入对象和宏不读取、不执行", "排版和复杂表格结构不保留"]}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("file")
    parser.add_argument("--format", required=True)
    args = parser.parse_args()
    file_path = Path(args.file).resolve(strict=True)
    if not file_path.is_file() or not 0 < file_path.stat().st_size <= 30 * 1024 * 1024:
        raise ValueError("知识文件必须在30MB以内")
    functions = {"pdf": extract_pdf, "docx": extract_docx, "xlsx": extract_xlsx, "pptx": extract_pptx, "rtf": extract_rtf}
    if args.format not in functions:
        raise ValueError("不支持此文件格式，旧版DOC/XLS/PPT需先另存为现代Office格式或文本")
    text, details = functions[args.format](file_path)
    text = text.replace("\x00", "").strip()
    if len(text) > MAX_CHARACTERS:
        raise ValueError("提取文字超过400万字符，请拆分后导入")
    print(json.dumps({"ok": True, "text": text, **details}, ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(json.dumps({"ok": False, "error": str(error)[:500]}, ensure_ascii=False))
