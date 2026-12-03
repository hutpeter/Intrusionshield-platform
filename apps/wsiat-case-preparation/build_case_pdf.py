"""Rebuild the fictional case PDF using ReportLab."""
import json
from pathlib import Path

from reportlab.lib.enums import TA_LEFT
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfgen import canvas
from reportlab.platypus import Paragraph
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parent
case = json.loads((ROOT / "case.json").read_text(encoding="utf-8"))
pdf = canvas.Canvas(str(ROOT / "case-record.pdf"), pagesize=(612, 792), invariant=True)
pdf.setTitle("Fictional WSIAT appeal file")
pdf.setFont("Helvetica-Bold", 22)
pdf.drawString(52, 724, "Fictional WSIAT appeal file")
pdf.setFont("Helvetica", 12)
pdf.drawString(52, 700, case["id"])
for page, source in enumerate(case["sources"], start=2):
    y = 660 - (page - 2) * 27
    label = f'{source["title"]} - page {page}'
    pdf.drawString(52, y, label)
    pdf.linkRect("", source["id"], (52, y - 3, 540, y + 14), relative=0)
pdf.drawString(52, 45, "Fictional case record | Page 1")
pdf.showPage()

style = ParagraphStyle("Evidence", alignment=TA_LEFT, fontName="Helvetica", fontSize=13, leading=20)
for page, source in enumerate(case["sources"], start=2):
    pdf.bookmarkPage(source["id"])
    pdf.addOutlineEntry(source["title"], source["id"])
    pdf.setFont("Helvetica-Bold", 19)
    pdf.drawString(52, 724, source["title"])
    pdf.setFont("Helvetica", 12)
    pdf.drawString(52, 695, f'Recorded {source["recordedOn"]} | {source["language"].upper()}')
    excerpt = Paragraph(escape(source["excerpt"]), style)
    _, height = excerpt.wrap(500, 560)
    excerpt.drawOn(pdf, 52, 650 - height)
    pdf.drawString(52, 45, f"Fictional case record | Page {page}")
    pdf.showPage()
pdf.save()
