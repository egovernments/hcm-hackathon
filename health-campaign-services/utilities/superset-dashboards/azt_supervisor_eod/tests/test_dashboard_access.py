"""Dashboard access in build_dashboard.py, run end to end (main()) against a fake Superset that keeps its objects:
HF supervisors get one row-level-security rule that limits them to their own facility, campaign managers get no
rule, and running the build a second time updates the roles, rule, users, datasets, charts and dashboard in place
instead of creating duplicates."""
import re
import urllib.parse

import build_dashboard as bd
import pytest

HFS = [{"hf_code": "HF-01", "name": "Alpha HC", "n": 30}, {"hf_code": "hf 02", "name": "Beta HC", "n": 20},
       {"hf_code": "HF-03", "name": "Gamma HC", "n": 10}]
DATA_DATASETS = ("su_azt_team_day", "su_azt_sync_hour", "su_azt_locality", "su_azt_points", "su_azt_routes",
                 "su_azt_card_trend", "su_azt_actions")
CREATE_ENDPOINTS = {"database", "dataset", "chart", "dashboard", "rowlevelsecurity", "security/roles",
                    "security/users"}


class FakeSuperset:
    """The REST endpoints build_dashboard.py uses, with objects kept between runs."""

    def __init__(self):
        self.store = {r: {} for r in CREATE_ENDPOINTS}
        self.next_id, self.calls, self.permissions = 1, [], {}
        self._add("database", {"database_name": "ClickHouse (team)"})
        self._add("security/roles", {"name": "Gamma"})

    def _add(self, resource, body):
        oid, self.next_id = self.next_id, self.next_id + 1
        self.store[resource][oid] = dict(body, id=oid, columns=[{"id": 1, "column_name": "team"}])
        return oid

    def named(self, resource, key, value):
        return [o for o in self.store[resource].values() if o.get(key) == value]

    def api(self, method, path, body=None):
        self.calls.append((method, path, body))
        path, _, q = path.partition("?q=")
        q = urllib.parse.unquote(q)
        if path == "security/login":
            return {"access_token": "token"}
        if path == "security/csrf_token/":
            return {"result": "csrf"}
        if path == "sqllab/execute/":
            if "round_label" in body["sql"]:
                return {"data": [{"round_label": "Round 2", "day_label": "R2 · Day 04", "lat": 9.1, "lon": 7.4}]}
            return {"data": HFS}
        if path == "security/permissions/":
            return {"result": [{"id": 1}]}
        if path == "security/permissions-resources/":
            page = int(re.search(r"page:(\d+)", q)[1])
            return {"result": [] if page else [{"id": 1000 + d, "view_menu": {"name": f"[ClickHouse].[t](id:{d})"}}
                                                for d in self.store["dataset"]]}
        if m := re.fullmatch(r"security/roles/(\d+)/permissions", path):
            self.permissions[int(m[1])] = body["permission_view_menu_ids"]
            return {}
        if m := re.fullmatch(r"(.+?)/(\d+)(/refresh)?", path):
            obj = self.store[m[1]].get(int(m[2]))
            if obj is None:
                raise SystemExit(f"{method} {path} failed: HTTP 404")
            if method == "GET":
                return {"result": dict(obj, dashboards=[{"id": d} for d in obj.get("dashboards", [])])}
            if not m[3]:
                obj.update(body)
            return {}
        resource = path.rstrip("/")
        if method == "POST":
            return {"id": self._add(resource, body)}
        found = re.search(r"col:(\w+),opr:eq,value:'([^']*)'", q)
        rows = self.store[resource].values()
        return {"result": [o for o in rows if not found or o.get(found[1]) == found[2]]}


@pytest.fixture
def superset(monkeypatch, tmp_path):
    fake, writes = FakeSuperset(), []
    monkeypatch.setattr(bd, "api", fake.api)
    monkeypatch.setattr(bd, "ch_write", writes.append)
    monkeypatch.setattr(bd, "STATE", tmp_path / "chart_ids.json")
    monkeypatch.setattr(bd, "STATE_IDS", {})
    monkeypatch.setattr(bd, "HEADERS", {})
    monkeypatch.setattr(bd, "DB_ID", None)
    monkeypatch.setenv("SUPERSET_PASSWORD", "admin-pw")
    monkeypatch.setenv("USER_PASSWORD", "user-pw")
    monkeypatch.setenv("TEST_SUPERVISORS", "3")
    fake.writes = writes
    return fake


def _ids(fake):
    sup = fake.named("security/roles", "name", bd.ROLE_SUP)[0]["id"]
    mgr = fake.named("security/roles", "name", bd.ROLE_MGR)[0]["id"]
    gamma = fake.named("security/roles", "name", "Gamma")[0]["id"]
    return sup, mgr, gamma


def test_supervisors_get_one_rule_limiting_every_data_dataset_to_their_facility(superset):
    bd.main()
    sup, mgr, _ = _ids(superset)
    (rule,) = superset.store["rowlevelsecurity"].values()
    data_ids = {superset.named("dataset", "table_name", t)[0]["id"] for t in DATA_DATASETS}
    assert rule["roles"] == [sup] and set(rule["tables"]) == data_ids and rule["filter_type"] == "Regular"
    assert rule["clause"] == bd.RLS_CLAUSE
    assert "analytics.su_azt_user_facility" in rule["clause"] and "current_username()" in rule["clause"]


def test_campaign_manager_sees_everything(superset):
    bd.main()
    sup, mgr, gamma = _ids(superset)
    assert all(mgr not in r["roles"] for r in superset.store["rowlevelsecurity"].values())
    assert superset.permissions[mgr] == superset.permissions[sup]        # same datasets, no row filter
    (manager,) = superset.named("security/users", "username", bd.MANAGER)
    assert manager["roles"] == [gamma, mgr]
    (dash,) = superset.store["dashboard"].values()
    assert dash["roles"] == [sup, mgr]


def test_each_test_supervisor_is_mapped_to_their_own_facility(superset):
    bd.main()
    sup, _, gamma = _ids(superset)
    for login in ("sup_hf_01", "sup_hf_02", "sup_hf_03"):
        (u,) = superset.named("security/users", "username", login)
        assert u["roles"] == [gamma, sup]
    (insert,) = superset.writes
    assert insert.startswith("INSERT INTO analytics.su_azt_user_facility (username, hf_code)")
    assert "('sup_hf_01', 'HF-01')" in insert and "('sup_hf_02', 'hf 02')" in insert


def test_rerun_updates_in_place_instead_of_duplicating(superset):
    bd.main()
    first = {r: dict(objs) for r, objs in superset.store.items()}
    superset.calls.clear()
    bd.main()
    assert {r: sorted(o) for r, o in superset.store.items()} == {r: sorted(o) for r, o in first.items()}
    creates = [(m, p) for m, p, _ in superset.calls if m == "POST" and p.rstrip("/") in CREATE_ENDPOINTS]
    assert creates == []
    puts = {re.sub(r"/\d+", "/{id}", p) for m, p, _ in superset.calls if m == "PUT"}
    assert {"rowlevelsecurity/{id}", "security/users/{id}", "chart/{id}", "dashboard/{id}", "dataset/{id}"} <= puts
    assert len(superset.store["rowlevelsecurity"]) == 1 and len(superset.store["security/users"]) == 4
    assert [r["name"] for r in superset.store["security/roles"].values()].count(bd.ROLE_SUP) == 1


def test_a_chart_deleted_in_superset_is_created_again(superset):
    bd.main()
    lost = next(iter(bd.STATE_IDS))
    del superset.store["chart"][bd.STATE_IDS[lost]]
    bd.main()
    assert bd.STATE_IDS[lost] in superset.store["chart"]
    assert len(superset.store["chart"]) == len(bd.STATE_IDS)
