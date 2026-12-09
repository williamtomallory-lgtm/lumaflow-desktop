"""Build local document artifacts and apply literal edits to copies of Office files."""

import base64
import csv
import io
import os
import re
import sys
from decimal import Decimal
from pathlib import Path
from xml.sax.saxutils import escape

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "runtime" / "chat-document-deps"))


def encoded(buffer):
    return {"base64": base64.b64encode(buffer.getvalue()).decode("ascii")}


def create_document(body):
    fmt, title, text = body["format"], body["title"], body["text"]
    buffer = io.BytesIO()
    if fmt == "xlsx":
        from openpyxl import Workbook
        from openpyxl.styles import Font

        book = Workbook()
        sheet = book.active
        sheet.title = "数据"
        for row_index, row in enumerate(csv.reader(io.StringIO(text, newline="")), 1):
            if row_index > 20000 or len(row) > 128:
                raise ValueError("表格最多支持 2 万行、128 列。")
            for column, value in enumerate(row, 1):
                cell = sheet.cell(row_index, column)
                if row_index > 1 and re.fullmatch(r"[+-]?(?:0|[1-9]\d{0,11})(?:\.\d{1,6})?", value):
                    cell.value = Decimal(value)
                else:
                    cell.value = value
                    cell.data_type = "s"
                if row_index == 1:
                    cell.font = Font(bold=True)
        sheet.freeze_panes = "A2"
        book.save(buffer)
    elif fmt == "pptx":
        from pptx import Presentation
        from pptx.util import Inches, Pt

        deck = Presentation()
        deck.slide_width = Inches(13.333)
        deck.slide_height = Inches(7.5)
        sections = re.split(r"(?m)^#{1,3}\s+", text)
        blocks = []
        for section in sections:
            lines = section.strip().splitlines()
            if lines:
                blocks.append((lines[0], lines[1:]))
        for heading, lines in blocks[:60]:
            for start in range(0, max(1, len(lines)), 6):
                slide = deck.slides.add_slide(deck.slide_layouts[1])
                slide.shapes.title.text = heading if start == 0 else heading + "（续）"
                frame = slide.placeholders[1].text_frame
                for index, line in enumerate(lines[start:start + 6]):
                    p = frame.add_paragraph() if index else frame.paragraphs[0]
                    p.text = re.sub(r"^\s*[-*]\s+", "", line)
                    p.font.size = Pt(22)
        deck.save(buffer)
    elif fmt == "pdf":
        from reportlab.lib.pagesizes import A4
        from reportlab.lib.styles import ParagraphStyle
        from reportlab.pdfbase import pdfmetrics
        from reportlab.pdfbase.cidfonts import UnicodeCIDFont
        from reportlab.pdfbase.ttfonts import TTFont
        from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer

        windows_fonts = Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts"
        cjk = windows_fonts / "msyh.ttc"
        if cjk.is_file():
            pdfmetrics.registerFont(TTFont("LumaFlowText", str(cjk), subfontIndex=0))
        else:
            pdfmetrics.registerFont(UnicodeCIDFont("STSong-Light"))
        font = "LumaFlowText" if cjk.is_file() else "STSong-Light"

        def paragraph(value, size):
            style = ParagraphStyle("document", fontName=font, fontSize=size, leading=size * 1.55, wordWrap="CJK")
            return Paragraph(escape(value), style)

        story = [paragraph(title, 19), Spacer(1, 16)]
        for line in text.splitlines():
            heading = re.match(r"^#{1,6}\s+(.+)", line)
            story.append(paragraph(heading[1] if heading else line, 14 if heading else 10.5) if line.strip() else Spacer(1, 9))
        SimpleDocTemplate(buffer, pagesize=A4, title=title).build(story)
    elif fmt == "rtf":
        def encode(value):
            result = []
            utf16 = value.encode("utf-16-le", errors="replace")
            for index in range(0, len(utf16), 2):
                char = int.from_bytes(utf16[index:index + 2], "little")
                if char in (92, 123, 125):
                    result.append("\\" + chr(char))
                elif 32 <= char < 127:
                    result.append(chr(char))
                else:
                    result.append(r"\u" + str(char if char < 32768 else char - 65536) + "?")
            return "".join(result)

        lines = [r"{\rtf1\ansi\uc1", r"\b " + encode(title) + r"\b0\par "]
        lines.extend(encode(line) + r"\par " for line in text.splitlines())
        buffer.write(("".join(lines) + "}").encode("ascii"))
    else:
        raise ValueError("此格式没有可用的文档生成器。")
    return encoded(buffer)


def replace_runs(runs, before, after):
    values = [run.text for run in runs]
    source = "".join(values)
    matches = list(re.finditer(re.escape(before), source))
    if not matches:
        return 0
    starts = []
    total = 0
    for value in values:
        starts.append(total)
        total += len(value)
    for match in reversed(matches):
        first, last = match.span()
        insert = True
        for index, value in enumerate(values):
            start, end = starts[index], starts[index] + len(value)
            if start >= last:
                break
            if end <= first or not value:
                continue
            run = runs[index]
            left, right = max(0, first - start), min(len(value), last - start)
            run.text = run.text[:left] + (after if insert else "") + run.text[right:]
            insert = False
    return len(matches)


def edit_document(filename, body, checked_zip):
    fmt, before, after = body["format"], body["from"], body["to"]
    if not before or before == after or len(before) > 500 or len(after) > 500:
        raise ValueError("请提供不同且不超过 500 字的原文字和替换文字。")
    with checked_zip(Path(filename)):
        pass
    count = 0
    buffer = io.BytesIO()
    if fmt == "docx":
        from docx import Document

        document = Document(filename)
        def paragraphs(container):
            for p in container.paragraphs:
                yield p
            seen = set()
            for table in container.tables:
                for row in table.rows:
                    for cell in row.cells:
                        if cell._tc in seen:
                            continue
                        seen.add(cell._tc)
                        yield from paragraphs(cell)

        count = sum(replace_runs(p.runs, before, after) for p in paragraphs(document))
        for section in document.sections:
            for area in (section.header, section.footer, section.first_page_header, section.first_page_footer,
                         section.even_page_header, section.even_page_footer):
                if not area.is_linked_to_previous:
                    count += sum(replace_runs(p.runs, before, after) for p in paragraphs(area))
        document.save(buffer)
    elif fmt == "xlsx":
        from openpyxl import load_workbook

        book = load_workbook(filename, keep_links=False)
        for sheet in book.worksheets:
            if sheet.max_row > 20000 or sheet.max_column > 128:
                raise ValueError("工作表超过 2 万行或 128 列，请拆分后修改。")
            for row in sheet.iter_rows():
                for cell in row:
                    if cell.data_type == "s" and isinstance(cell.value, str) and before in cell.value:
                        count += cell.value.count(before)
                        cell.value = cell.value.replace(before, after)
                        cell.data_type = "s"
        book.save(buffer)
    elif fmt == "pptx":
        from pptx import Presentation

        deck = Presentation(filename)
        def shapes_text(shapes):
            for shape in shapes:
                if shape.has_text_frame:
                    yield shape.text_frame
                if shape.has_table:
                    yield from (cell.text_frame for cell in shape.table.iter_cells() if not cell.is_spanned)
                if hasattr(shape, "shapes"):
                    yield from shapes_text(shape.shapes)
        count = sum(replace_runs(p.runs, before, after) for slide in deck.slides
                    for frame in shapes_text(slide.shapes) for p in frame.paragraphs)
        deck.save(buffer)
    else:
        raise ValueError("此格式没有原版式的文字替换工具。")
    if not count:
        raise ValueError("没有找到要替换的原文字。")
    return {**encoded(buffer), "count": count}
