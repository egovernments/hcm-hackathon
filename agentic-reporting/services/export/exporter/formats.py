"""The formats on offer. A renderer takes the document and returns (bytes, extension)."""
import importlib

X = "application/vnd.openxmlformats-officedocument."
FORMATS = {
    "pdf": ("PDF report", "For printing and sending: A4, charts, map, and how the numbers were worked out", "pdf", "application/pdf"),
    "xlsx": ("Excel workbook", "To filter, sort and check: one sheet per section and per status, charts, definitions, raw data", "xlsx", X + "spreadsheetml.sheet"),
    "docx": ("Word report", "To edit before sending: today's report layout, with real headings, tables and charts", "docx", X + "wordprocessingml.document"),
    "pptx": ("PowerPoint briefing", "For a review meeting: one message per slide, with charts you can edit", "pptx", X + "presentationml.presentation"),
    "csv": ("CSV data", "For other tools: one file, or a zip with one per section", "csv", "text/csv; charset=utf-8"),
    "superset": ("Superset dashboard", "To import into Apache Superset: database, datasets, charts and dashboard, with no passwords", "superset", "application/zip"),
    "phone": ("Phone picture", "One tall picture to share in a messaging app", "phone", "image/png"),
    "message": ("Message text", "Short text to paste into WhatsApp or SMS", "message", "text/plain; charset=utf-8"),
    "checklist": ("Mop-up checklist", "To print and take to the field: one block per area, with boxes to tick", "checklist", "application/pdf"),
}


def renderer(kind):
    return importlib.import_module(f".{'pdf' if kind == 'pdf' else kind + '_out'}", __package__).render
