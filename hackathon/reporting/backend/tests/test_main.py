from fastapi.testclient import TestClient

from app import main, report
from app.main import app


def test_other_host_names_are_refused_and_headers_are_set(monkeypatch, tmp_path):
    # The real page is built from ../frontend, which these tests do not need.
    (tmp_path / "index.html").write_text("<!doctype html>")
    monkeypatch.setattr(main, "STATIC", tmp_path)
    assert TestClient(app, base_url="http://attacker.example").get("/").status_code == 400
    response = TestClient(app, base_url="http://localhost").get("/")
    assert response.status_code == 200
    assert "default-src 'self'" in response.headers["content-security-policy"]
    assert response.headers["cache-control"] == "no-store"


def test_campaign_list_needs_only_a_valid_tenant(monkeypatch):
    asked = []
    monkeypatch.setattr(report, "list_campaigns", lambda tenant: asked.append(tenant) or [])
    client = TestClient(app, base_url="http://localhost")
    assert client.get("/campaigns", headers={"X-Tenant-Id": "so"}).status_code == 200
    assert client.get("/campaigns", headers={"X-Tenant-Id": "x' OR 1=1"}).status_code == 422
    assert asked == ["so"]
