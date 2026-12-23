"""The server hands out the built React dashboard when it exists, and the legacy page when it does not."""
import pytest
from fastapi.testclient import TestClient

from app import main


@pytest.fixture
def client():
    return TestClient(main.app)


@pytest.fixture
def dist(tmp_path, monkeypatch):
    (tmp_path / "assets").mkdir()
    (tmp_path / "index.html").write_text("<!doctype html><title>REACT-BUILD</title>", encoding="utf-8")
    (tmp_path / "assets" / "app-abc123.js").write_text("console.log(1)", encoding="utf-8")
    (tmp_path / "secret.txt").write_text("outside assets", encoding="utf-8")
    monkeypatch.setenv("NIRAMAYA_UI_DIST", str(tmp_path))
    return tmp_path


def test_serves_the_react_build_at_the_root_without_caching_the_entry_page(client, dist):
    r = client.get("/")
    assert r.status_code == 200 and "REACT-BUILD" in r.text
    assert r.headers["cache-control"] == "no-cache"


def test_serves_hashed_assets_with_long_caching(client, dist):
    r = client.get("/assets/app-abc123.js")
    assert r.status_code == 200 and r.text == "console.log(1)"
    assert "immutable" in r.headers["cache-control"]


def test_security_headers_are_unchanged_on_the_new_page(client, dist):
    h = client.get("/").headers
    assert "frame-ancestors 'none'" in h["content-security-policy"] and "script-src 'self'" in h["content-security-policy"]
    assert h["x-content-type-options"] == "nosniff" and h["x-frame-options"] == "DENY"


@pytest.mark.parametrize("path", ["/assets/../secret.txt", "/assets/%2e%2e/secret.txt", "/assets/..%2fsecret.txt",
                                  "/assets/missing.js", "/assets/"])
def test_cannot_walk_out_of_the_assets_folder_or_fetch_what_is_not_there(client, dist, path):
    r = client.get(path)
    assert r.status_code == 404
    assert "outside assets" not in r.text


def test_falls_back_to_the_legacy_page_when_there_is_no_build(client, tmp_path, monkeypatch):
    monkeypatch.setenv("NIRAMAYA_UI_DIST", str(tmp_path / "nothing"))
    r = client.get("/")
    assert r.status_code == 200 and "REACT-BUILD" not in r.text
    assert client.get("/assets/app-abc123.js").status_code == 404
    assert client.get("/api/health").json() == {"ok": True}


def test_api_routes_still_win_over_the_page(client, dist):
    assert client.get("/api/health").json() == {"ok": True}
    assert client.get("/api/state").status_code == 401


def test_flag_detail_says_which_assigned_households_have_a_delivery():
    """The coverage map marks the unvisited ones, so the count must agree with the coverage figure of the team table."""
    import time
    from app import config as C
    main.replay.reset()
    t = C.SIM_START
    while t < C.SIM_END:
        t += 600
        main.replay.advance_to(t)
    main.replay.sim_anchor, main.replay.wall_anchor = t, time.time()
    c = TestClient(main.app)
    token = c.post("/api/login", json={"user_id": "M-1", "pin": C.DEMO_PIN}).json()["token"]
    heads = {"X-Token": token}
    state = c.get("/api/state", headers=heads).json()
    flag = next(f for f in state["flags"] if f["rule_id"] == "COVERAGE_GAP")
    worker = next(w for w in state["workers"] if w["id"] == flag["worker_id"])
    homes = c.get(f"/api/flags/{flag['id']}", headers=heads).json()["households"]
    assert len(homes) == worker["households_assigned"]
    assert sum(h["visited"] for h in homes) == worker["households_visited"] < len(homes)
    assert set(homes[0]) == {"lat", "lon", "visited"}   # a position and a yes/no only: no household id
