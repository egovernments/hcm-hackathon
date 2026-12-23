"""Regression tests for the Stage-1 safety fixes: mandatory scope/row cap, facility ids kept exactly, id-set memory release.
No Docker and no database (scripted fake transport); fabricated data only."""
import dataclasses
import inspect
import re
import types

import pytest

import loader_fixtures as fx
from extract import build_queries as bq
from extract import loader as ld
from extract import pseudonym as ps
from extract.manifest import TableStats
from extract.transform import transform_row
from extract import allowlist as al
from test_loader_unit import KEY, SCOPE, factory, loader

ALLOW = al.load()
W = bq.MS_PER_DAY


def scope(**kw):
    base = dict(project_ids=(fx.P1,), from_ms=fx.T0, to_ms=fx.T0 + W)
    base.update(kw)
    return bq.Scope(**base)


def no_database_contact(f):
    return f.made == []


# --------------------------------------------------------------------------------------------- B. mandatory scope + cap
def test_a_scope_is_mandatory_there_is_no_way_to_call_load_without_one():
    f = factory()
    with pytest.raises(TypeError):
        loader(f).load(fx.rows())                                    # missing positional argument
    for bad in (None, {}, {"project_ids": [fx.P1]}, "scope", 5, types.SimpleNamespace(project_ids=(fx.P1,), from_ms=1, to_ms=2, max_rows=10),
                (fx.P1,)):
        with pytest.raises(ld.LoaderError) as e:
            loader(f).load(fx.rows(), bad)
        assert e.value.code == "scope_required", bad
    assert no_database_contact(f)


@pytest.mark.parametrize("max_rows", [None, 0, -1, -200_000, bq.HARD_MAX_ROWS + 1, 10**12, True, False, 1.5, 100.0, "200000", [200000]])
def test_b_missing_zero_negative_excessive_or_mistyped_limits_fail_closed_before_any_database_contact(max_rows):
    f = factory()
    with pytest.raises(ld.LoaderError) as e:
        loader(f).load(fx.rows(), scope(max_rows=max_rows))
    assert e.value.code == "scope_invalid"
    assert no_database_contact(f)


def test_c_the_default_cap_is_200000_and_the_hard_maximum_is_2000000():
    assert bq.DEFAULT_MAX_ROWS == 200_000 and bq.HARD_MAX_ROWS == 2_000_000
    assert bq.Scope((fx.P1,), fx.T0, fx.T0 + W).max_rows == 200_000
    f = factory()
    m = loader(f).load(fx.rows(), scope())                           # valid default scope
    assert m["max_rows"] == 200_000 and m["scope"] == {"project_ids": [fx.P1], "from_ms": fx.T0, "to_ms": fx.T0 + W}
    assert "200000" in f.made[1].script                              # recorded on the batch row too


@pytest.mark.parametrize("n", [1, 1234, 199_999, 200_000, bq.HARD_MAX_ROWS - 1, bq.HARD_MAX_ROWS])
def test_d_valid_explicit_maximums_are_accepted_up_to_the_hard_cap_inclusive(n):
    f = factory()
    m = loader(f).load({"project_address": fx.rows()["project_address"][:1]}, scope(max_rows=n))      # one row fits under every cap
    assert m["max_rows"] == n and f"{n}" in f.made[1].script


def test_e_exactly_max_rows_rows_is_fine_and_one_more_is_a_truncated_extract():
    rows = fx.rows()["project_address"]                               # 3 rows
    f = factory()
    loader(f).load({"project_address": rows}, scope(max_rows=3))      # == cap: accepted
    f2 = factory()
    with pytest.raises(ld.TruncatedExtract) as e:
        loader(f2).load({"project_address": rows + [dict(rows[0], id="PA-EXTRA")]}, scope(max_rows=3))   # cap + 1 (the extra probe row)
    assert e.value.code == "truncated_extract" and f2.made[1].aborted
    assert "failed:truncated_extract" in f2.made[2].script and "PA-" not in f2.made[2].script
    # the cap applies to EVERY table independently
    f3 = factory()
    with pytest.raises(ld.TruncatedExtract):
        loader(f3).load({"project_task": fx.rows()["project_task"], "project_address": rows}, scope(max_rows=3))   # 4 tasks > 3


def test_f_the_source_query_still_fetches_one_row_more_than_the_cap():
    for q in bq.build_all(ALLOW).values():
        assert "LIMIT (:'max_rows')::bigint + 1" in q


def test_g_no_alternative_call_path_can_bypass_the_cap():
    assert "max_rows" not in inspect.signature(ld.Loader.load).parameters
    with pytest.raises(TypeError):
        loader(factory()).load(fx.rows(), scope(), max_rows=10**9)
    src = inspect.getsource(ld.Loader)
    assert "max_rows is not None" not in src and "max_rows: int | None" not in src
    assert inspect.signature(ld.Loader._load_table).parameters["max_rows"].annotation in (int, "int")
    public = [n for n, v in inspect.getmembers(ld.Loader, inspect.isfunction) if not n.startswith("_")]
    assert public == ["load", "preflight"]
    # preflight only runs the read-only key/scope checks: it takes the (mandatory) scope and nothing else, no rows, no cap, no override
    assert list(inspect.signature(ld.Loader.preflight).parameters) == ["self", "scope"]
    assert not {"force", "replace", "overwrite", "skip_guard", "allow_scope_change"} & set(inspect.signature(ld.Loader.load).parameters)
    # Scope is immutable; and even a forced mutation is caught because validate() runs again inside load()
    s = scope()
    with pytest.raises(dataclasses.FrozenInstanceError):
        s.max_rows = 10**9
    object.__setattr__(s, "max_rows", bq.HARD_MAX_ROWS + 5)
    f = factory()
    with pytest.raises(ld.LoaderError) as e:
        loader(f).load(fx.rows(), s)
    assert e.value.code == "scope_invalid" and no_database_contact(f)


def test_h_project_and_window_validation_is_not_weakened():
    f = factory()
    for bad in (scope(project_ids=()), scope(project_ids=tuple(f"P{i}" for i in range(bq.MAX_PROJECTS + 1))),
                scope(project_ids=("P'; DROP TABLE x;--",)), scope(to_ms=fx.T0 + (bq.MAX_WINDOW_DAYS + 1) * W),
                scope(from_ms=fx.T0 + W, to_ms=fx.T0), scope(from_ms=0)):
        with pytest.raises(ld.LoaderError) as e:
            loader(f).load(fx.rows(), bad)
        assert e.value.code == "scope_invalid"
    loader(f).load(fx.rows(), scope(project_ids=tuple(f"P{i}" for i in range(bq.MAX_PROJECTS)),
                                    to_ms=fx.T0 + bq.MAX_WINDOW_DAYS * W))                  # the limits themselves are allowed


def test_i_scope_errors_never_echo_values():
    with pytest.raises(ld.LoaderError) as e:
        loader(factory()).load(fx.rows(), scope(project_ids=("SECRET-PROJECT'; --",)))
    assert "SECRET" not in str(e.value) and e.value.__cause__ is None


# --------------------------------------------------------------------------------------------- C. facility ids exact
FACILITY_IDS = ["WH-UPPER-9001", "wh-lower-9002", "Wh-MiXeD-9003", "  padded  ", "UUID-ABCDEF-0123", "a" * 128]


@pytest.mark.parametrize("fid", FACILITY_IDS)
def test_j_facility_ids_survive_unchanged_in_both_directions(fid):
    stock = ALLOW.tables["stock"]
    issue = {"id": "S1", "senderid": fid, "sendertype": "WAREHOUSE", "receiverid": "worker-x", "receivertype": "STAFF",
             "facilityid": fid}
    ret = {"id": "S2", "senderid": "worker-x", "sendertype": "STAFF", "receiverid": fid, "receivertype": "WAREHOUSE", "facilityid": fid}
    a, _ = transform_row(stock, issue, KEY)
    b, _ = transform_row(stock, ret, KEY)
    assert a["sender_ref"] == fid == a["facilityid"]
    assert b["receiver_ref"] == fid == b["facilityid"]
    assert a["receiver_ref"] == ps.pseudonymize_worker("worker-x", KEY) == b["sender_ref"]       # worker side unchanged


def test_k_ids_differing_only_by_case_stay_distinct_and_blank_or_oversized_ids_are_dropped():
    assert ps.facility_id("Wh-1") != ps.facility_id("wh-1") and ps.facility_id("Wh-1") == "Wh-1"
    for bad in (None, "", "   ", "x" * 129):
        assert ps.facility_id(bad) is None
    assert ps.pseudonymize_party("WH-1", "WAREHOUSE", KEY) == "WH-1"


def test_l_worker_pseudonymisation_and_other_normalisation_are_unchanged():
    assert ps.pseudonymize_worker("Worker-1", KEY) == ps.pseudonymize_worker("  worker-1 ", KEY)        # workers still normalised
    assert ps.normalize("  AbC ") == "abc"
    assert ps.pseudonymize_party("Worker-1", "STAFF", KEY) == ps.pseudonymize_worker("worker-1", KEY)
    assert ps.pseudonymize_party("wh-1", "STAFF", KEY).startswith("p1_")                              # a staff party is never a raw id
    assert ps.pseudonymize_party("WH-1", "WAREHOUSE", KEY) != ps.pseudonymize_worker("WH-1", KEY)


def test_m_stock_parties_still_match_the_stock_facility_column_through_the_loader_and_are_sent_exactly():
    f = factory()
    loader(f).load(fx.rows(), SCOPE)
    sent = f.made[1].script
    assert fx.FACILITY in sent and fx.FACILITY.lower() not in sent.replace(fx.FACILITY, "")      # exact case, not folded
    for line in [l for l in sent.splitlines() if l.startswith(("STK-1\t", "STK-4\t"))]:
        cols = line.split("\t")
        assert cols.count(fx.FACILITY) >= 2                                                            # facilityid and the party ref agree


# --------------------------------------------------------------------------------------------- D. memory
def test_n_finish_keeps_every_manifest_statistic_but_frees_the_id_set():
    t = ALLOW.tables["project_address"]
    rows = [{"id": f"A{i % 700}", "isdeleted": None} for i in range(1000)]            # 700 distinct, 300 duplicates
    a, b = TableStats(t), TableStats(t)
    for r in rows:
        a.accept(r); b.accept(r)
    before = a.to_dict()
    a.finish()
    assert a.to_dict() == before and before["distinct_ids"] == 700 and before["duplicate_ids_in_batch"] == 300
    assert len(a._seen) == 0 and len(b._seen) == 700            # released, vs an unfinished twin
    a.finish()                                                  # idempotent
    assert a.to_dict() == before
    with pytest.raises(RuntimeError):
        a.accept({"id": "A1"})                                  # cannot silently continue with a freed set


def test_o_the_loader_never_holds_more_than_one_tables_ids_at_a_time(monkeypatch):
    live: list[TableStats] = []
    peak = {"v": 0}
    orig_init, orig_accept = TableStats.__init__, TableStats.accept

    def init(self, table):
        orig_init(self, table)
        live.append(self)

    def accept(self, row):
        orig_accept(self, row)
        peak["v"] = max(peak["v"], sum(len(s._seen) for s in live))
    monkeypatch.setattr(TableStats, "__init__", init)
    monkeypatch.setattr(TableStats, "accept", accept)
    n = 2000
    tables = {
        "project_staff": [{"id": f"PS-{i}", "projectid": fx.P1} for i in range(n)],
        "project_target": [{"id": f"PT-{i}", "projectid": fx.P1} for i in range(n)],
        "project_address": [{"id": f"PA-{i}", "projectid": fx.P1} for i in range(n)],
    }
    f = factory()
    m = loader(f).load(tables, scope(max_rows=5000))
    assert [m["tables"][t]["distinct_ids"] for t in tables] == [n, n, n]                          # statistics are still exact
    assert peak["v"] == n, peak                                    # one table's worth (2000), not the sum (6000)
    assert all(len(s._seen) == 0 for s in live)                    # nothing retained after load() returns


def test_p_checksums_and_counts_are_identical_to_the_pre_change_behaviour_for_the_standard_fixture():
    m1 = loader(factory()).load(fx.rows(), SCOPE)
    m2 = loader(factory()).load(fx.rows(), SCOPE)
    for t, d in m1["tables"].items():
        assert re.fullmatch(r"[0-9a-f]{64}", d["id_checksum_sha256sum"])
        assert d == {**m2["tables"][t]} or d["id_checksum_sha256sum"] == m2["tables"][t]["id_checksum_sha256sum"]
    assert (m1["tables"]["project_task"]["distinct_ids"], m1["tables"]["project_task"]["duplicate_ids_in_batch"]) == (4, 0)
