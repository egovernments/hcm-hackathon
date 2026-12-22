import io

from fastapi.testclient import TestClient
from openpyxl import load_workbook

from app import export, report
from app.main import app

RESULT = {
    "title": "T",
    "logic": ["How"],
    "columns": [{"key": "a", "label": "A"}, {"key": "n", "label": "N"}],
    "rows": [{"a": "=1+1", "n": -5}, {"a": None, "n": 2}],
}


def test_csv_stops_text_running_as_a_formula_but_keeps_numbers():
    lines = export.to_csv(RESULT).decode("utf-8-sig").splitlines()
    assert lines == ["A,N", "'=1+1,-5", ",2"]


def test_excel_keeps_text_as_text_and_explains_itself():
    book = load_workbook(io.BytesIO(export.to_xlsx(RESULT)))
    cell = book["Report"]["A2"]
    assert (cell.value, cell.data_type, book["Report"]["B2"].value) == ("=1+1", "s", -5)
    assert book["About"]["A3"].value == "How"


def test_export_endpoint_names_the_file_without_campaign_details(monkeypatch):
    monkeypatch.setattr(report, "run", lambda s: {**RESULT, "spec": s.model_dump(mode="json")})
    client = TestClient(app, base_url="http://localhost")
    response = client.post("/reports/export?format=csv", json={"columns": ["ward"]})
    assert response.status_code == 200
    assert response.headers["content-disposition"].startswith('attachment; filename="distribution-')
    assert client.post("/reports/export?format=pdf", json={"columns": ["ward"]}).status_code == 422
