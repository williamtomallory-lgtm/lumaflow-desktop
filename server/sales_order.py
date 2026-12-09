"""Render both sales-order files from the same checked line items."""
import io
import os
import unicodedata
from decimal import Decimal
from datetime import date
from math import ceil
from pathlib import Path
from xml.sax.saxutils import escape

from chat_document import encoded

HEADERS = ("使用位置", "型号", "图片", "规格  (MM)", "材质", "颜色", "功率(w)", "光源",
           "数量", "单价（元）", "金额（元）", "备注")
WIDTHS = (13.8056, 12.0370, 27.9352, 23.5185, 20.5556, 13.5278,
          15.1389, 14.7407, 14.75, 17.2963, 17.2963, 24.6852)
BLUE = "#9DC3E6"
BORDER = "#000000"
TITLE = "销售定单"
META_HEIGHTS = (37, 37, 37, 30)
META = (
    ((2, 2, "客户称呼"), (3, 4, "customer"), (5, 5, "销售"), (6, 7, "seller"),
     (8, 8, "定单号"), (9, 11, "number")),
    ((2, 2, "客户电话"), (3, 4, "phone"), (5, 5, "联系方式"), (6, 7, "contact"),
     (8, 8, "日期"), (9, 11, "date")),
    ((2, 2, "项目名称"), (3, 4, "project"), (5, 5, "监督投诉"), (6, 7, "complaint"),
     (8, 8, "交货日期"), (9, 11, "delivery")),
    ((2, 2, "所在地"), (3, 4, "location"), (5, 5, "联系地址"), (6, 11, "address")),
)


def product_photo(filename):
    from PIL import Image, ImageOps
    with Image.open(filename) as photo:
        photo = ImageOps.exif_transpose(photo)
        photo.thumbnail((450, 450))
        result = Image.new("RGB", photo.size, "white")
        color = photo.convert("RGBA")
        result.paste(color, mask=color.getchannel("A"))
        buffer = io.BytesIO()
        result.save(buffer, "JPEG", quality=88, optimize=True)
        buffer.seek(0)
        return buffer, *result.size


def metadata(header):
    for groups in META:
        yield [(start, end, header.get(label, label), label not in header) for start, end, label in groups]


def notes(header):
    yield "收货信息：" + header.get("shipping", "") + "　　 备注：", header.get("shippingNote", ""), 32
    yield "1、" + header.get("freightTerms", ""), "", 28
    yield "2、结款方式：" + header.get("paymentTerms", ""), "", 28
    yield "3、产品质保期：" + header.get("warrantyTerms", ""), "", 28
    yield "4、友情提示：", header.get("deliveryTerms", ""), 32
    if header.get("terms"):
        yield "补充条款：" + header["terms"], "", 28


def text_height(text, width, minimum):
    lines = str(text).splitlines() or [""]
    count = 0
    for line in lines:
        characters = sum(2 if unicodedata.east_asian_width(char) in ("F", "W") else 1 for char in line)
        count += max(1, ceil(characters / width))
    return max(minimum, count * 15 + 4)


def xlsx(header, lines, total, payments):
    from xlsxwriter import Workbook
    result = io.BytesIO()
    with Workbook(result, {"in_memory": True, "strings_to_formulas": False, "strings_to_urls": False}) as book:
        sheet = book.add_worksheet("报价单")
        common = {"font_name": "微软雅黑", "font_size": 14, "border": 1, "border_color": BORDER,
                  "align": "center", "valign": "vcenter", "text_wrap": True}
        normal = book.add_format(common)
        item = book.add_format({**common, "bold": True})
        model = book.add_format({**common, "bold": True, "font_size": 9.5})
        strong = book.add_format({**common, "bold": True, "font_size": 16})
        title = book.add_format({**common, "bg_color": BLUE, "bold": True, "font_size": 18})
        money = book.add_format({**common, "num_format": '"¥"#,##0.00', "bold": True})
        final = book.add_format({**common, "num_format": '"¥"#,##0.00', "bold": True, "font_size": 16})
        left = book.add_format({**common, "align": "left", "bold": True, "font_size": 16})
        date_style = book.add_format({**common, "num_format": "yyyy-mm-dd", "bold": True, "font_size": 16})
        spacer = book.add_format({"top": 1, "bottom": 1, "border_color": BORDER})
        red = book.add_format({"font_name": "微软雅黑", "font_size": 16, "bold": True, "font_color": "#FF0000"})
        footer_rule = book.add_format({**common, "align": "left", "bold": True, "font_size": 16, "bottom": 0})
        for col, width in enumerate(WIDTHS):
            sheet.set_column_pixels(col, col, round(width * 7))
        sheet.set_row(0, 33)
        sheet.merge_range(0, 0, 0, 11, TITLE, title)
        sheet.merge_range(1, 0, 4, 1, "", strong)
        for row, groups in enumerate(metadata(header), 1):
            height = META_HEIGHTS[row - 1]
            sheet.set_row(row, max(text_height(text, sum(WIDTHS[start:end + 1]) * .73, height) for start, end, text, _label in groups))
            for start, end, text, _label in groups:
                style = left if row == 4 and start == 6 else strong
                if start == end:
                    sheet.write(row, start, text, style)
                else:
                    sheet.merge_range(row, start, row, end, text, style)
                    if start == 9 and row in (2, 3) and text:
                        try:
                            day = date.fromisoformat(text)
                        except ValueError:
                            continue
                        sheet.write_datetime(row, start, day, date_style)
        sheet.set_row(5, 27)
        sheet.merge_range(5, 0, 5, 11, "", spacer)
        sheet.set_row(6, 45)
        sheet.write_row(6, 0, HEADERS, strong)
        for row, (values, (photo, width, height)) in enumerate(lines, 7):
            row_height = max(text_height(value, col_width * .78, 100) for value, col_width in zip(values, WIDTHS))
            sheet.set_row(row, row_height)
            sheet.write_row(row, 0, values, item)
            sheet.write(row, 1, values[1], model)
            sheet.write(row, 11, values[11], normal)
            sheet.write_number(row, 9, float(values[9]), money)
            sheet.write_formula(row, 10, f"=ROUND(I{row + 1}*J{row + 1},2)", money, float(values[10]))
            cell_width, cell_height = round(WIDTHS[2] * 7), 100 * 4 / 3
            scale = min((cell_width - 16) / width, (cell_height - 12) / height)
            sheet.insert_image(row, 2, "商品图.jpg", {"image_data": photo, "x_scale": scale, "y_scale": scale,
                "x_offset": round((cell_width - width * scale) / 2), "y_offset": round((row_height * 4 / 3 - height * scale) / 2),
                "object_position": 1, "description": values[1]})
        row = 7 + len(lines)
        sheet.set_row(row, max(46, text_height(header.get("summaryNote", ""), sum(WIDTHS[:8]) * .73, 46),
                               text_height(header.get("receiptNote", ""), WIDTHS[-1] * .73, 46)))
        sheet.merge_range(row, 0, row, 7, header.get("summaryNote", ""), left)
        quantity = sum(values[8] for values, _photo in lines)
        sheet.write_formula(row, 8, f"=SUM(I8:I{row})", strong, quantity)
        sheet.write_string(row, 9, "合算（元）", strong)
        sheet.write_formula(row, 10, f"=SUM(K8:K{row})", final, float(total))
        sheet.write(row, 11, header.get("receiptNote", ""), normal)
        for index, (text, emphasis, height) in enumerate(notes(header)):
            row += 1
            sheet.set_row(row, text_height(text + emphasis, sum(WIDTHS) * .65, height))
            style = footer_rule if index in (1, 2, 3) else left
            sheet.merge_range(row, 0, row, 11, text, style)
            if emphasis:
                sheet.write_rich_string(row, 0, style, text, red, emphasis, style)
        row += 1
        sheet.set_row(row, 165)
        for start, end, (label, filename, width, height, dpi) in [(0, 5, payments[0]), (6, 11, payments[1])]:
            sheet.merge_range(row, start, row, end, "", normal)
            scale = min(155 / width, 204 / height)
            cell_width = sum(round(w * 7) for w in WIDTHS[start:end + 1])
            sheet.insert_image(row, start, str(filename), {"x_scale": scale * dpi[0] / 96, "y_scale": scale * dpi[1] / 96,
                "x_offset": round((cell_width - width * scale) / 2), "y_offset": 8,
                "object_position": 1, "description": label})
        sheet.hide_gridlines(2)
        sheet.freeze_panes(7, 0)
        sheet.set_landscape()
        sheet.set_paper(9)
        sheet.set_margins(0.25, 0.25, 0.4, 0.4)
        sheet.fit_to_pages(1, 0)
        sheet.print_area(0, 0, row, 11)
        sheet.repeat_rows(6)
        sheet.set_footer("&C第 &P 页 / 共 &N 页")
    return result


def pdf(header, lines, total, payments):
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.cidfonts import UnicodeCIDFont
    from reportlab.pdfbase.ttfonts import TTFont
    from reportlab.platypus import Image, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    font = "OrderText"
    font_dir = Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts"
    font_path = font_dir / "msyh.ttc"
    bold_path = font_dir / "msyhbd.ttc"
    if font_path.is_file():
        pdfmetrics.registerFont(TTFont(font, str(font_path), subfontIndex=0))
    else:
        font = "STSong-Light"
        pdfmetrics.registerFont(UnicodeCIDFont(font))
    bold_font = font
    if bold_path.is_file():
        bold_font = "OrderTextBold"
        pdfmetrics.registerFont(TTFont(bold_font, str(bold_path), subfontIndex=0))
    page = landscape(A4)
    excel_widths = [round(x * 7) * .75 for x in WIDTHS]
    scale = (page[0] - 62) / sum(excel_widths)
    widths = [w * scale for w in excel_widths]

    def para(text, size=14, align=1, bold=True, emphasis=""):
        size *= scale
        style = ParagraphStyle("Order", fontName=bold_font if bold else font, fontSize=size,
                               leading=size * 1.32, wordWrap="CJK", alignment=align)
        content = escape(str(text))
        if emphasis:
            content += '<font color="#ff0000">' + escape(emphasis) + '</font>'
        return Paragraph(content.replace("\n", "<br/>"), style)

    def fitted_size(text, width, size, minimum):
        longest = max(pdfmetrics.stringWidth(line, bold_font, size * scale)
                      for line in (str(text).splitlines() or [""]))
        return max(minimum, min(size, size * (width - 9) / longest)) if longest else size

    def fit(text, width, size, minimum=10):
        return para(text, fitted_size(text, width, size, minimum))

    grid = ("GRID", (0, 0), (-1, -1), 0.52, colors.HexColor(BORDER))
    middle = ("VALIGN", (0, 0), (-1, -1), "MIDDLE")
    box = [[para(TITLE, 18)] + [""] * 11]
    spans = [("SPAN", (0, 0), (-1, 0)), ("SPAN", (0, 1), (1, 4))]
    for row, groups in enumerate(metadata(header), 1):
        cells = [""] * 12
        for start, end, value, label in groups:
            cells[start] = fit(value, widths[start], 16) if label else para(value, 16, 0 if row == 4 and start == 6 else 1)
            if start != end:
                spans.append(("SPAN", (start, row), (end, row)))
        box.append(cells)
    head = Table(box, colWidths=widths, minRowHeights=[h * scale for h in (30, 30, 30, 30, 26)],
                 style=TableStyle([grid, middle, ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor(BLUE)),
                                   ("LEFTPADDING", (0, 0), (-1, -1), 4), ("RIGHTPADDING", (0, 0), (-1, -1), 4), *spans]))
    rows = [[fit(label, width, 16) for label, width in zip(HEADERS, widths)]]
    heights = [45 * scale]
    model_styles = []
    for values, (photo, width, height) in lines:
        image_scale = min((widths[2] - 14 * scale) / width, (77 - 12) * scale / height)
        photo.seek(0)
        image = Image(photo, width * image_scale, height * image_scale)
        cells = [para(f"¥{value:,.2f}") if i in (9, 10) else para(value, bold=i != 11) for i, value in enumerate(values)]
        cells[2] = image
        cells[1] = values[1]
        row = len(rows)
        size = fitted_size(values[1], widths[1], 11, 5) * scale
        model_styles.extend([("FONTSIZE", (1, row), (1, row), size),
                             ("LEADING", (1, row), (1, row), size * 1.3)])
        for col in (9, 10):
            cells[col] = fit(f"¥{values[col]:,.2f}", widths[col], 14, 8)
        rows.append(cells)
        heights.append(77 * scale)
    footer_index = len(rows)
    quantity = sum(values[8] for values, _photo in lines)
    rows.append([para(header.get("summaryNote", ""), 16, 0)] + [""] * 7 +
                [para(quantity, 16), fit("合算（元）", widths[9], 16), fit(f"¥{total:,.2f}", widths[10], 16, 8),
                 para(header.get("receiptNote", ""), 14)])
    heights.append(46 * scale)
    table_spans = [("SPAN", (0, footer_index), (7, footer_index))]
    for text, emphasis, height in notes(header):
        row = len(rows)
        table_spans.append(("SPAN", (0, row), (11, row)))
        rows.append([para(text, 16, 0, emphasis=emphasis)] + [""] * 11)
        heights.append(height * scale)
    payment_row = len(rows)
    payment_cells = [""] * 12
    for col, (_, filename, width, height, _dpi) in zip((0, 6), payments):
        ratio = min(95 / width, 116 / height)
        payment_cells[col] = Image(str(filename), width * ratio, height * ratio)
    rows.append(payment_cells)
    heights.append(128)
    table_spans.extend([("SPAN", (0, payment_row), (5, payment_row)),
                        ("SPAN", (6, payment_row), (11, payment_row)),
                        ("ALIGN", (0, payment_row), (-1, payment_row), "CENTER")])
    table = Table(rows, colWidths=widths, repeatRows=1, minRowHeights=heights,
                  style=TableStyle([grid, middle, *table_spans, *model_styles,
                                    ("NOSPLIT", (0, footer_index), (-1, -1)),
                                    ("ALIGN", (2, 1), (2, footer_index - 1), "CENTER"),
                                    ("ALIGN", (1, 1), (1, footer_index - 1), "CENTER"),
                                    ("FONTNAME", (1, 1), (1, footer_index - 1), bold_font),
                                    ("LEFTPADDING", (0, 0), (-1, -1), 4),
                                    ("RIGHTPADDING", (0, 0), (-1, -1), 4)]))
    result = io.BytesIO()
    doc = SimpleDocTemplate(result, pagesize=page, leftMargin=25, rightMargin=25, topMargin=24, bottomMargin=29, title=TITLE)
    def page_footer(canvas, document):
        canvas.setFont(font, 8)
        canvas.setFillColor(colors.HexColor("#48574f"))
        canvas.drawString(31, 13, "订单号  " + header["number"])
        canvas.drawRightString(page[0] - 31, 13, "第 %d 页" % document.page)

    doc.build([head, Spacer(1, 12 * scale), table], onFirstPage=page_footer, onLaterPages=page_footer)
    return result


def create_order(order):
    header = order["header"]
    lines = []
    for item in order["items"]:
        price = Decimal(item["price"])
        model = "\n".join(dict.fromkeys(filter(None, (item["model"], item["code"]))))
        values = (item["location"], model, "", item["spec"], item["material"], item["color"],
                  item["power"], item["light"], item["quantity"], price, price * item["quantity"], item["note"])
        lines.append((values, product_photo(item["image"])))
    total = sum(values[10] for values, _photo in lines)
    from PIL import Image
    payments = []
    for label, name in (("微信收款码", "wechat.png"), ("支付宝收款码", "alipay.png")):
        filename = Path(order["paymentDirectory"]) / name
        if not filename.is_file():
            raise ValueError("本机缺少订单" + label + "，请先配置收款图片。")
        with Image.open(filename) as picture:
            payments.append((label, filename, *picture.size, picture.info.get("dpi", (96, 96))))
    return [{"format": "xlsx", **encoded(xlsx(header, lines, total, payments))},
            {"format": "pdf", **encoded(pdf(header, lines, total, payments))}]
