import re

import pytest
from fastapi.testclient import TestClient

from app.main import WEB, create_app
from app.settings import ROOT, load_settings


@pytest.fixture
def client():
    return TestClient(create_app(load_settings({})))


def test_the_page_is_served_at_the_root_with_its_scripts_and_styles(client):
    page = client.get("/")
    assert page.status_code == 200 and page.headers["content-type"].startswith("text/html")
    assert "<title>Boundary crosswalk</title>" in page.text
    for path, kind in (
        ("/web/app.js", "javascript"),
        ("/web/logic.js", "javascript"),
        ("/web/styles.css", "css"),
    ):
        asset = client.get(path)
        assert asset.status_code == 200 and kind in asset.headers["content-type"], path
    assert client.get("/web/nope.js").status_code == 404
    assert client.get("/web/../defaults.env").status_code == 404
    assert client.get("/health").json()["status"] == "ok"  # the calls are still there


def test_the_page_may_run_only_its_own_code_and_cannot_be_framed(client):
    for path in ("/", "/web/app.js", "/web/styles.css"):
        headers = client.get(path).headers
        policy = headers["content-security-policy"]
        assert "default-src 'self'" in policy and "frame-ancestors 'none'" in policy
        assert "unsafe-inline" not in policy and "unsafe-eval" not in policy and "*" not in policy
        assert headers["x-content-type-options"] == "nosniff"
        assert headers["referrer-policy"] == "no-referrer"
    assert "content-security-policy" not in client.get("/health").headers


def test_the_page_loads_nothing_from_another_host_and_has_no_inline_code():
    for file in sorted(WEB.iterdir()):
        text = file.read_text(encoding="utf-8")
        assert not re.search(r"https?://(?!www\.w3\.org/2000/svg)", text), file.name
        assert "innerHTML" not in text and "outerHTML" not in text, file.name
        assert "localStorage" not in text and "sessionStorage" not in text, file.name
        assert "document.cookie" not in text and "eval(" not in text, file.name
    page = (WEB / "index.html").read_text(encoding="utf-8")
    assert not re.search(r"<script(?![^>]*\bsrc=)", page)  # no inline script
    assert "style=" not in page and "<style" not in page and not re.search(r"\son\w+=", page)


def test_the_image_carries_the_page():
    assert "COPY web ./web" in (ROOT / "Dockerfile").read_text()


def test_every_control_in_the_page_has_a_label():
    page = (WEB / "index.html").read_text(encoding="utf-8")
    for control in re.findall(r"<(?:select|input)[^>]*\bid=\"([^\"]+)\"", page):
        assert re.search(rf"<label[^>]*\bfor=\"{control}\"", page), control
    assert 'lang="en"' in page and 'name="viewport"' in page


def test_the_match_panel_is_in_the_page_with_its_own_scripts_and_no_inline_style(client):
    page = (WEB / "index.html").read_text()
    assert 'id="match"' in page and 'id="match-maps"' in page and 'id="match-tour"' in page
    assert all(f'id="match-{kind}"' in page for kind in ("first", "second", "both"))
    assert "style=" not in page and "onclick" not in page
    for path in ("/web/match.js", "/web/match-logic.js"):
        answer = client.get(path)
        assert answer.status_code == 200 and "javascript" in answer.headers["content-type"]
    assert "innerHTML" not in (WEB / "match.js").read_text()


def test_the_match_panels_classes_do_not_reuse_one_the_page_styles_for_something_else():
    styles, panel = (WEB / "styles.css").read_text(), (WEB / "match.js").read_text()
    # ".working" is the waiting state, a row of two; the panel's disclosure once took its layout.
    assert 'className: "working"' not in panel and 'className: "match-working"' in panel
    assert ".match-working summary" in styles and ".side-by-side .figures" in styles
    assert not re.search(r"^\.working (summary|\.sum|\.match-)", styles, re.MULTILINE)
