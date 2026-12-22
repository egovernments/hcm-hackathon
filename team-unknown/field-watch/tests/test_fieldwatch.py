import os
import sys

import pytest
import yaml

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from fieldwatch import alerts, dataset, engine, metrics, tune, workflow as wf  # noqa: E402
from fieldwatch.generate import generate  # noqa: E402
from fieldwatch.geo import dist_to_polygon_m, point_in_polygon  # noqa: E402
from fieldwatch.simulate import simulate_supervisors  # noqa: E402
from fieldwatch.store import Store  # noqa: E402

RULES = os.path.join(os.path.dirname(__file__), "..", "rules", "default.yml")


@pytest.fixture(scope="module")
def ds(tmp_path_factory):
    d = tmp_path_factory.mktemp("seed")
    generate(d, seed=7)
    return dataset.load(d)


@pytest.fixture()
def flagged(ds):
    rules, v = engine.load_rules(RULES)
    st = Store()
    engine.run(ds, rules, st, v)
    return st, rules


# ---- geometry ----
SQ = [(0, 0), (0, 0.01), (0.01, 0.01), (0.01, 0)]


def test_point_in_polygon():
    assert point_in_polygon(0.005, 0.005, SQ)
    assert not point_in_polygon(0.02, 0.005, SQ)


def test_distance_to_polygon():
    assert dist_to_polygon_m(0.005, 0.005, SQ) == 0
    d = dist_to_polygon_m(0.01 + 600 / 111320, 0.005, SQ)  # 600 m north of top edge
    assert 590 < d < 610


# ---- data ----
def test_generation_is_deterministic(tmp_path):
    generate(tmp_path / "a", seed=3)
    generate(tmp_path / "b", seed=3)
    a = (tmp_path / "a" / "delivery_events.csv").read_text()
    assert a == (tmp_path / "b" / "delivery_events.csv").read_text()


# ---- detection accuracy against planted anomalies ----
def test_every_planted_anomaly_is_caught(ds, flagged):
    st, _ = flagged
    m = metrics.compute(st, ds)
    assert m["recall_pct"] == 100.0, m["missed"]


def test_silent_near_miss_does_not_fire(ds, flagged):
    st, _ = flagged
    keys = {(f["check"], f["subject_id"]) for f in st.flags()}
    silent = {(r.check, r.subject_id) for r in ds.truth.itertuples() if r.kind == "near_miss_silent"}
    assert silent and not (silent & keys)


def test_default_rules_have_false_alarms_to_tune(ds, flagged):
    st, _ = flagged
    m = metrics.compute(st, ds)
    assert m["precision_pct"] < 100


def test_flags_never_precede_their_data(flagged):
    st, _ = flagged
    for f in st.flags():
        assert f["detected_ts"] >= f["event_ts"]


def test_flag_wording_is_a_signal_not_an_accusation(flagged):
    st, _ = flagged
    banned = ("fraud", "cheat", "stole", "theft", "lied", "fake")
    for f in st.flags():
        assert f["message"].startswith("Worth checking:")
        assert not any(b in f["message"].lower() for b in banned)


# ---- rules are config, not code ----
def test_rule_threshold_change_changes_flags(ds, tmp_path):
    rules, v = engine.load_rules(RULES)
    base = Store()
    engine.run(ds, rules, base, v)
    for r in rules:
        if r["id"] == "R-RATE-01":
            r["params"]["max_events"] = 20
    st = Store()
    engine.run(ds, rules, st, v)
    assert len(st.flags()) < len(base.flags())


def test_disabled_rule_raises_nothing(ds):
    rules, v = engine.load_rules(RULES)
    for r in rules:
        r["enabled"] = r["id"] == "R-DUP-01"
    st = Store()
    engine.run(ds, rules, st, v)
    assert {f["rule_id"] for f in st.flags()} == {"R-DUP-01"}


def test_more_specific_scope_wins(ds):
    rules, v = engine.load_rules(RULES)
    rules.append(dict(id="R-RATE-01", check="delivery_rate", title="x", enabled=True,
                      severity="high", notify="supervisor",
                      scope={"campaign": ds.meta["campaign"], "setting": "*"},
                      params={"window_minutes": 10, "max_events": 50}))
    st = Store()
    engine.run(ds, rules, st, v)
    assert not [f for f in st.flags() if f["rule_id"] == "R-RATE-01"]


# ---- workflow guardrails ----
def _first_flag(st):
    return st.flags()[0]


def test_happy_path_is_fully_audited(flagged):
    st, _ = flagged
    f = _first_flag(st)
    a = f["supervisor_id"]
    for i, s in enumerate((wf.IN_REVIEW, wf.VALIDATED, wf.ACTION, wf.CLOSED)):
        wf.transition(st, f["flag_id"], a, s, f["detected_ts"] + (i + 1) * 1000, "step")
    trail = st.audit(f["flag_id"])
    assert [t["to_status"] for t in trail] == ["NEW", "IN_REVIEW", "VALIDATED", "ACTION_TAKEN", "CLOSED"]
    assert all(t["actor"] for t in trail)


def test_dismissal_requires_a_reason(flagged):
    st, _ = flagged
    f = _first_flag(st)
    with pytest.raises(wf.WorkflowError):
        wf.transition(st, f["flag_id"], f["supervisor_id"], wf.DISMISSED, 1, reason="  ")
    wf.transition(st, f["flag_id"], f["supervisor_id"], wf.DISMISSED, 1, reason="GPS drift")


def test_cannot_skip_steps(flagged):
    st, _ = flagged
    f = _first_flag(st)
    with pytest.raises(wf.WorkflowError):
        wf.transition(st, f["flag_id"], f["supervisor_id"], wf.CLOSED, 1)


def test_supervisor_cannot_act_on_or_see_other_teams(flagged):
    st, _ = flagged
    f = _first_flag(st)
    other = "SUP-2" if f["supervisor_id"] == "SUP-1" else "SUP-1"
    with pytest.raises(wf.AccessDenied):
        wf.transition(st, f["flag_id"], other, wf.IN_REVIEW, 1)
    assert all(x["supervisor_id"] == other for x in wf.visible_flags(st, other))


# ---- alerts ----
def test_alerts_route_only_to_responsible_supervisor(ds, flagged, tmp_path):
    st, _ = flagged
    sent = alerts.dispatch(st, ds, alerts.OutboxEmail(tmp_path))
    emails = ds.supervisors.set_index("supervisor_id").email
    assert sent
    for flag_id, to, path in sent:
        assert to == emails[st.flag(flag_id)["supervisor_id"]]
        assert open(path).read().startswith(f"To: {to}")


# ---- feedback loop ----
def test_tuning_removes_false_alarms_without_losing_real_ones(ds, flagged, tmp_path):
    st, rules = flagged
    simulate_supervisors(st, ds)
    sugg = tune.suggest(st, rules)
    assert sugg and all(s["suggested"] > s["current"] for s in sugg if s["suggested"])
    out = tmp_path / "tuned.yml"
    assert tune.apply(RULES, sugg, out) == 2
    r2, v2 = engine.load_rules(out)
    st2 = Store()
    engine.run(ds, r2, st2, v2)
    m = metrics.compute(st2, ds)
    assert m["recall_pct"] == 100.0 and m["precision_pct"] == 100.0


def test_metrics_report_the_three_brief_measures(ds, flagged):
    st, _ = flagged
    simulate_supervisors(st, ds)
    m = metrics.compute(st, ds)
    assert m["median_event_to_flag_min"] > 0 and m["median_flag_to_closure_min"] > 0
    assert 0 < m["dismissal_rate_pct"] < 100
