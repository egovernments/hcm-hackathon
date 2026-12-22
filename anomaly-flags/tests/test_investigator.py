"""Stage 2: the rule-based investigator and its validator. No LLM, no network, no database writes."""
import copy
import json

import pytest

from app import config as C
from app import evidence
from app import investigator as inv
from app.db import Db
from app.replay import Replay

ALL_RULES = ["ODD_HOURS", "RATE", "GEOFENCE", "LOAD_MISMATCH", "DUPLICATE_BENEFICIARY", "DOWN_SYNC", "COVERAGE_GAP"]


@pytest.fixture(scope="module")
def world():
    db = Db(":memory:")
    r = Replay(db)
    r.reset()
    t = C.SIM_START
    while t < C.SIM_END:
        t += 300
        r.advance_to(t)
    packs = {f["id"]: evidence.build_pack(db, f["id"], t) for f in db.all("SELECT id FROM flags")}
    return db, packs


def pack_for(world, rule, worker, nth=0):
    db, packs = world
    fid = db.all("SELECT id FROM flags WHERE rule_id=? AND worker_id=? ORDER BY id", (rule, worker))[nth]["id"]
    return packs[fid]


def kind_id(pack, kind):
    return next(f["id"] for f in pack["facts"] if f["kind"] == kind)


def result_for(world, rule, worker):
    p = pack_for(world, rule, worker)
    return p, inv.investigate(p)


def with_text(res, section, text, idx=0):
    r = copy.deepcopy(res)
    if section == "summary":
        r["summary"]["text"] = text
    elif section == "hyp":
        r["hypotheses"][idx]["text"] = text
    elif section == "check":
        r["next_checks"][idx]["how"] = text
    elif section == "caveat":
        r["caveats"].append(text)
    return r


# ---------------------------------------------------------------- every rule, every flag
@pytest.mark.parametrize("rule", ALL_RULES)
def test_each_rule_produces_a_valid_complete_rule_based_result(world, rule):
    db, packs = world
    ids = [f["id"] for f in db.all("SELECT id FROM flags WHERE rule_id=?", (rule,))]
    assert ids
    for fid in ids:
        p, res = packs[fid], inv.investigate(packs[fid])
        assert inv.validate(res, p) == []
        assert res["source"] == "rules" and res["fallback_reason"] is None and res["schema_version"] == inv.SCHEMA_VERSION
        assert res["flag_id"] == fid and res["rule_id"] == rule
        assert len(res["hypotheses"]) >= 2 and len(res["next_checks"]) >= 3
        assert res["summary"]["cites"] and "signal to check" in res["summary"]["text"].lower()
        assert set(res) >= set(inv.RESULT_JSON_SCHEMA["required"])
        json.dumps(res)                                                      # serialisable


def test_hypotheses_are_ranked_and_each_has_a_legitimate_explanation_option(world):
    _, packs = world
    for p in packs.values():
        res = inv.investigate(p)
        rank = {"LOW": 0, "MEDIUM": 1, "HIGH": 2}
        order = [rank[h["likelihood"]] for h in res["hypotheses"]]
        assert order == sorted(order, reverse=True)
        assert [h["id"] for h in res["hypotheses"]] == [f"H{i}" for i in range(1, len(res["hypotheses"]) + 1)]
        assert any(h["category"] in ("benign", "data_quality") for h in res["hypotheses"])     # never only a concerning story
        assert all(not (h["category"] == "concerning" and h["likelihood"] == "HIGH") for h in res["hypotheses"])
        assert any("signal to check" in c.lower() for c in res["caveats"])
        assert res["missing_data"] == p["missing_data"]                                         # limitations carried over unchanged


def test_every_hypothesis_cites_real_facts_and_checks_reference_real_hypotheses(world):
    _, packs = world
    for p in packs.values():
        res = inv.investigate(p)
        fact_ids = {f["id"] for f in p["facts"]}
        for h in res["hypotheses"]:
            assert (set(h["supports"]) | set(h["contradicts"])) and set(h["supports"]) | set(h["contradicts"]) <= fact_ids
        hids = {h["id"] for h in res["hypotheses"]}
        for c in res["next_checks"]:
            assert set(c["related_hypotheses"]) <= hids and set(c["cites"]) <= fact_ids


# ---------------------------------------------------------------- the two named examples
def test_w09_legitimate_border_community_is_ranked_first_and_not_treated_as_concerning(world):
    p, res = result_for(world, "GEOFENCE", "W-09")
    top = res["hypotheses"][0]
    assert top["label"] == "Community at the edge of the area" and top["category"] == "benign" and top["likelihood"] == "HIGH"
    assert {kind_id(p, k) for k in ("out_of_area_summary", "direction", "assigned_households")} == set(top["supports"])
    assert "may" in top["text"] and "1.38 times the area radius" in top["text"] and "to the W" in top["text"]
    assert not [h for h in res["hypotheses"] if h["category"] == "concerning"]                 # evidence does not support one
    gps = next(h for h in res["hypotheses"] if h["label"] == "GPS position error")
    assert gps["likelihood"] == "LOW" and gps["contradicts"] == [kind_id(p, "gps_trail")]       # pings outside too: a one-off error is less likely
    assert any("microplan" in c["check"] for c in res["next_checks"])
    assert "Community at the edge of the area" in res["summary"]["text"]


@pytest.mark.parametrize("worker", ["W-05", "W-10"])
def test_far_out_of_area_deliveries_get_a_different_assessment_than_the_decoy(world, worker):
    p, res = result_for(world, "GEOFENCE", worker)
    assert res["hypotheses"][0]["label"] == "Different area covered" and res["hypotheses"][0]["likelihood"] == "MEDIUM"
    conc = [h for h in res["hypotheses"] if h["category"] == "concerning"]
    assert len(conc) == 1 and conc[0]["likelihood"] == "LOW"                                   # GPS pings corroborate the locations
    assert kind_id(p, "gps_trail") in conc[0]["contradicts"] and "requires verification" in conc[0]["text"]
    assert not any(h["label"] == "Community at the edge of the area" for h in res["hypotheses"])


def test_w07_offline_sync_is_explained_by_a_device_that_kept_recording(world):
    p, res = result_for(world, "DOWN_SYNC", "W-07")
    top = res["hypotheses"][0]
    assert top["label"] == "Device offline but still recording" and top["category"] == "benign" and top["likelihood"] == "HIGH"
    assert {kind_id(p, "work_during_gap"), kind_id(p, "sync_gap")} <= set(top["supports"])
    for needle in ("27 deliveries", "44 GPS pings", "216 minutes", "71 records", "13:35", "09:59"):
        assert needle in top["text"], needle
    labels = {h["label"]: h for h in res["hypotheses"]}
    assert labels["Problem with this device only"]["likelihood"] == "MEDIUM"
    wider = labels["Wider coverage problem"]
    assert wider["likelihood"] == "LOW" and wider["supports"] == [] and wider["contradicts"] == [kind_id(p, "peers_in_same_window")]
    assert not [h for h in res["hypotheses"] if h["category"] == "concerning"]                 # activity was recorded: nothing concerning to force
    assert "none of the 5 teammates" in labels["Problem with this device only"]["text"]


# ---------------------------------------------------------------- balanced reasoning from the evidence
def test_concerning_explanation_appears_only_when_the_evidence_supports_it(world):
    p = copy.deepcopy(pack_for(world, "DOWN_SYNC", "W-07"))
    work = next(f for f in p["facts"] if f["kind"] == "work_during_gap")["data"]
    work.update(deliveries=0, gps_pings=0, arrived_after_resume=0)                             # nothing recorded during the gap
    res = inv.investigate(p)
    assert inv.validate(res, p) == [] and res["fallback_reason"] is None
    conc = [h for h in res["hypotheses"] if h["category"] == "concerning"]
    assert len(conc) == 1 and conc[0]["likelihood"] == "MEDIUM" and "requires verification" in conc[0]["text"]
    assert not any(h["label"] == "Device offline but still recording" for h in res["hypotheses"])


def test_ongoing_gap_is_handled_without_claiming_a_resume_time(world):
    p = copy.deepcopy(pack_for(world, "DOWN_SYNC", "W-07"))
    g = next(f for f in p["facts"] if f["kind"] == "sync_gap")["data"]
    g.update(ongoing=True, resumed=None)
    res = inv.investigate(p)
    assert inv.validate(res, p) == [] and res["fallback_reason"] is None
    assert res["hypotheses"][0]["label"] == "Device offline or switched off" and "still ongoing" in res["hypotheses"][0]["text"]


def test_duplicate_restraint_and_dose_safety(world):
    p, res = result_for(world, "DUPLICATE_BENEFICIARY", "W-06")                                # ages differ, households differ
    assert res["hypotheses"][0]["label"] == "Wrong or reused beneficiary ID" and res["hypotheses"][0]["likelihood"] == "HIGH"
    assert not [h for h in res["hypotheses"] if h["category"] == "concerning"]                 # a two-dose story is not forced
    assert any("dosed twice" in c["check"] for c in res["next_checks"])                        # but the safety check is still recommended
    q = copy.deepcopy(p)
    next(f for f in q["facts"] if f["kind"] == "age_consistency")["data"].update(ages_match=True, ages_months=[47, 47])
    res2 = inv.investigate(q)
    assert inv.validate(res2, q) == []
    two = [h for h in res2["hypotheses"] if h["label"] == "Two doses in the same cycle"]
    assert len(two) == 1 and two[0]["category"] == "concerning" and two[0]["likelihood"] == "MEDIUM"
    assert "dose-safety" in two[0]["text"]


def test_load_mismatch_in_both_directions(world):
    p, res = result_for(world, "LOAD_MISMATCH", "W-02")
    labels = [h["label"] for h in res["hypotheses"]]
    assert labels[0] == "Unrecorded transfer, wastage or damage" and "Units unaccounted for" in labels and "Larger load than teammates" in labels
    cust = next(h for h in res["hypotheses"] if h["label"] == "Units unaccounted for")
    assert cust["category"] == "concerning" and cust["likelihood"] == "MEDIUM" and "45 units" in cust["text"]
    q = copy.deepcopy(p)
    led = next(f for f in q["facts"] if f["kind"] == "load_ledger")["data"]
    led.update(unaccounted=-5.0, unaccounted_pct=4.4)
    res2 = inv.investigate(q)
    assert inv.validate(res2, q) == [] and res2["fallback_reason"] is None
    assert res2["hypotheses"][0]["label"] == "Stock received from another source" and "5 units more" in res2["hypotheses"][0]["text"]


def test_rate_odd_hours_and_coverage_content(world):
    p, res = result_for(world, "RATE", "W-08")
    labels = {h["label"]: h for h in res["hypotheses"]}
    assert labels["Records entered together in bulk"]["likelihood"] == "MEDIUM"
    assert labels["Group dosing at one place"]["likelihood"] == "LOW" and labels["Group dosing at one place"]["contradicts"]
    assert "542 km/h" in labels["Recorded times may not reflect the visits"]["text"]
    p, res = result_for(world, "ODD_HOURS", "W-03")
    assert {h["label"] for h in res["hypotheses"]} == {"Phone clock or date setting", "Genuine work outside the usual hours", "Entry time may not match visit time"}
    assert "05:40" in res["hypotheses"][0]["text"] and "08:01" in res["hypotheses"][0]["text"]
    p, res = result_for(world, "COVERAGE_GAP", "W-12")
    labels = {h["label"]: h for h in res["hypotheses"]}
    assert labels["Part of the area may have been missed"]["likelihood"] == "LOW"              # unvisited households are spread out, not clustered
    assert labels["Data not yet received"]["likelihood"] == "LOW" and labels["Visits without a recorded outcome"]["likelihood"] == "MEDIUM"
    assert "20%" in labels["Slower progress than teammates"]["text"] and "40%" in labels["Slower progress than teammates"]["text"]


# ---------------------------------------------------------------- validator: references
def test_validator_accepts_all_generated_results_and_rejects_bad_citations(world):
    p, res = result_for(world, "DOWN_SYNC", "W-07")
    assert inv.validate(res, p) == []
    bad = copy.deepcopy(res)
    bad["hypotheses"][0]["supports"].append("F99")
    assert any("F99" in e for e in inv.validate(bad, p))
    bad = copy.deepcopy(res)
    bad["hypotheses"][0]["supports"] = ["banana"]
    assert any("not a fact ID" in e for e in inv.validate(bad, p))
    bad = copy.deepcopy(res)
    bad["hypotheses"][0]["supports"], bad["hypotheses"][0]["contradicts"] = [], []
    assert any("at least one" in e for e in inv.validate(bad, p))
    bad = copy.deepcopy(res)
    bad["summary"]["cites"] = ["F42"]
    assert any("summary" in e and "F42" in e for e in inv.validate(bad, p))
    bad = copy.deepcopy(res)
    bad["next_checks"][0]["cites"] = ["F77"]
    assert any("F77" in e for e in inv.validate(bad, p))
    bad = copy.deepcopy(res)
    bad["next_checks"][0]["related_hypotheses"] = ["H9"]
    assert any("unknown hypothesis" in e for e in inv.validate(bad, p))
    assert any("not in the evidence pack" in e for e in inv.validate(res, None))                # no pack: citations cannot be valid


@pytest.mark.parametrize("field", inv.RESULT_JSON_SCHEMA["required"])
def test_validator_requires_every_schema_field(world, field):
    p, res = result_for(world, "RATE", "W-08")
    bad = copy.deepcopy(res)
    del bad[field]
    assert any(field in e for e in inv.validate(bad, p))


def test_validator_rejects_invalid_likelihood_category_source_and_ids(world):
    p, res = result_for(world, "RATE", "W-08")
    for value in ("VERY_HIGH", "high", None, 3):
        bad = copy.deepcopy(res)
        bad["hypotheses"][0]["likelihood"] = value
        assert any("invalid likelihood" in e for e in inv.validate(bad, p)), value
    bad = copy.deepcopy(res)
    bad["hypotheses"][0]["category"] = "guilty"
    assert any("invalid category" in e for e in inv.validate(bad, p))
    bad = copy.deepcopy(res)
    bad["source"] = "somewhere"
    assert any("invalid source" in e for e in inv.validate(bad, p))
    assert inv.validate({**res, "source": "llm"}, p) == []                                       # later stages may produce 'llm'
    assert any("invalid source" in e for e in inv.validate({**res, "source": "llm"}, p, allowed_sources=("rules",)))
    bad = copy.deepcopy(res)
    bad["hypotheses"][1]["id"] = "H1"
    assert any("unique" in e for e in inv.validate(bad, p))
    bad = copy.deepcopy(res)
    bad["hypotheses"] = [h for h in bad["hypotheses"] if h["category"] != "concerning"] or bad["hypotheses"]
    bad["hypotheses"][0]["category"], bad["hypotheses"][0]["likelihood"] = "concerning", "HIGH"
    assert any("cannot be rated HIGH" in e for e in inv.validate(bad, p))


def test_missing_data_must_be_carried_over_unchanged(world):
    p, res = result_for(world, "LOAD_MISMATCH", "W-02")
    bad = copy.deepcopy(res)
    bad["missing_data"] = bad["missing_data"][1:]
    assert any("M1" in e for e in inv.validate(bad, p))
    bad = copy.deepcopy(res)
    bad["missing_data"][0]["text"] = "Everything is known."
    assert any("M1" in e for e in inv.validate(bad, p))


# ---------------------------------------------------------------- validator: unsupported claims
def test_numbers_times_and_identifiers_must_come_from_the_cited_facts(world):
    p, res = result_for(world, "DOWN_SYNC", "W-07")
    ok = res["hypotheses"][0]["text"]
    assert any("999" in e for e in inv.validate(with_text(res, "hyp", ok + " It affected 999 children."), p))
    assert any("03:33" in e for e in inv.validate(with_text(res, "hyp", ok + " It happened at 03:33."), p))
    assert any("W-99" in e for e in inv.validate(with_text(res, "hyp", ok + " W-99 may be involved."), p))
    assert any("999" in e for e in inv.validate(with_text(res, "summary", res["summary"]["text"] + " About 999 records."), p))
    assert any("999" in e for e in inv.validate(with_text(res, "check", "Check the 999 records on the device."), p))
    # a real number that exists in the pack, but in a fact this hypothesis does not cite, is still unsupported
    fake = copy.deepcopy(res)
    fake["hypotheses"][0]["text"] += " There are 40 assigned households."   # 40 is in worker_profile, which H1 does not cite
    assert any("40" in e for e in inv.validate(fake, p))
    fake["hypotheses"][0]["supports"].append(kind_id(p, "worker_profile"))   # once that fact is cited, the same sentence is supported
    assert inv.validate(fake, p) == []


# ---------------------------------------------------------------- validator: wording and safety
ACCUSATORY = ["The worker committed fraud.", "He was dishonest about it.", "This looks like cheating.", "The worker stole the stock.",
              "She lied about the visits.", "These records were deliberately changed.", "It was done on purpose.",
              "The worker should be punished.", "This is misconduct.", "The records were faked.", "He is a thief.",
              "This suggests corrupt behaviour.", "The worker is guilty.", "Consider disciplinary action.", "The units were pocketed."]


@pytest.mark.parametrize("phrase", ACCUSATORY)
def test_accusatory_language_is_rejected_everywhere(world, phrase):
    p, res = result_for(world, "LOAD_MISMATCH", "W-02")
    for section in ("hyp", "summary", "check", "caveat"):
        errs = inv.validate(with_text(res, section, (res["hypotheses"][0]["text"] if section == "hyp" else "May be relevant. ") + " " + phrase), p)
        assert any("accusatory" in e for e in errs), (section, phrase)


def test_ordinary_words_are_not_mistaken_for_accusations(world):
    p, res = result_for(world, "GEOFENCE", "W-09")
    text = res["hypotheses"][0]["text"] + " The points lie to the west and the households could lie outside the plan."
    assert inv.validate(with_text(res, "hyp", text), p) == []


def test_over_certain_and_uncautious_wording_is_rejected(world):
    p, res = result_for(world, "RATE", "W-08")
    assert any("over-certain" in e for e in inv.validate(with_text(res, "hyp", "This proves the records were bulk entered."), p))
    assert any("over-certain" in e for e in inv.validate(with_text(res, "summary", res["summary"]["text"] + " This is clearly the cause."), p))
    errs = inv.validate(with_text(res, "hyp", "The records were entered in bulk."), p)
    assert any("cautious wording" in e for e in errs)


def test_safety_caveats_are_required(world):
    p, res = result_for(world, "ODD_HOURS", "W-03")
    for keep in ([], ["The explanations below are possibilities."], res["caveats"][1:]):
        bad = copy.deepcopy(res)
        bad["caveats"] = keep
        assert any("caveats" in e for e in inv.validate(bad, p)), keep
    bad = copy.deepcopy(res)
    bad["caveats"] = [c for c in res["caveats"] if "supervisor decides" not in c]            # only the human-decides caveat removed
    assert any("supervisor decides" in e for e in inv.validate(bad, p))
    bad = copy.deepcopy(res)
    bad["summary"]["text"] = bad["summary"]["text"].replace("Signal to check", "Result")
    assert any("signal to check" in e for e in inv.validate(bad, p))


# ---------------------------------------------------------------- missing evidence and safe fallback
def test_missing_facts_remove_dependent_hypotheses_instead_of_inventing_evidence(world):
    p = copy.deepcopy(pack_for(world, "DOWN_SYNC", "W-07"))
    p["facts"] = [f for f in p["facts"] if f["kind"] not in ("work_during_gap", "movement_during_gap")]
    res = inv.investigate(p)
    assert inv.validate(res, p) == [] and res["fallback_reason"] is None
    assert not any(h["label"] == "Device offline but still recording" for h in res["hypotheses"])
    assert {h["label"] for h in res["hypotheses"]} == {"Problem with this device only", "Wider coverage problem"}


def test_no_usable_facts_gives_the_safe_fallback(world):
    p = copy.deepcopy(pack_for(world, "GEOFENCE", "W-09"))
    p["facts"] = [f for f in p["facts"] if f["kind"] in ("worker_profile", "peer_comparison")]    # only generic context left
    res = inv.investigate(p)
    assert res["fallback_reason"] == "insufficient_evidence" and res["hypotheses"] == [] and res["source"] == "rules"
    assert inv.validate(res, p) == []
    assert res["summary"]["cites"] == [] and "requiring verification" in res["summary"]["text"]
    assert len(res["next_checks"]) >= 2 and res["missing_data"] == p["missing_data"]


@pytest.mark.parametrize("bad_pack", [None, {}, {"facts": []}, {"facts": [{"id": "F1"}], "flag": {"rule_id": "NOPE"}}, "text", 7])
def test_invalid_packs_give_a_valid_fallback_and_never_raise(bad_pack):
    res = inv.investigate(bad_pack)
    assert res["fallback_reason"] == "invalid_pack" and res["source"] == "rules" and res["hypotheses"] == []
    assert inv.validate(res, None) == []


def test_validation_failure_returns_the_safe_fallback(world, monkeypatch):
    p = pack_for(world, "LOAD_MISMATCH", "W-02")
    original = inv.TEMPLATES["LOAD_MISMATCH"]

    def bad_template(c):
        original(c)
        c.hyps[0]["text"] = "The worker stole the stock."            # a template that produces unsafe text
    monkeypatch.setitem(inv.TEMPLATES, "LOAD_MISMATCH", bad_template)
    res = inv.investigate(p)
    assert res["fallback_reason"].startswith("validation_failed") and "accusatory" in res["fallback_reason"]
    assert res["hypotheses"] == [] and "stole" not in json.dumps(res)
    assert inv.validate(res, p) == []


def test_template_crash_returns_the_safe_fallback(world, monkeypatch):
    p = pack_for(world, "RATE", "W-08")
    monkeypatch.setitem(inv.TEMPLATES, "RATE", lambda c: 1 / 0)
    res = inv.investigate(p)
    assert res["fallback_reason"] == "template_error: ZeroDivisionError" and inv.validate(res, p) == []


def test_unsupported_number_from_a_template_triggers_the_fallback(world, monkeypatch):
    p = pack_for(world, "RATE", "W-08")
    original = inv.TEMPLATES["RATE"]

    def sloppy(c):
        original(c)
        c.hyps[0]["text"] += " About 777 records were affected."
    monkeypatch.setitem(inv.TEMPLATES, "RATE", sloppy)
    res = inv.investigate(p)
    assert res["fallback_reason"].startswith("validation_failed") and "777" in res["fallback_reason"]


# ---------------------------------------------------------------- determinism, purity, privacy
def test_output_is_deterministic_and_does_not_modify_the_pack(world):
    _, packs = world
    for p in packs.values():
        before = json.dumps(p, sort_keys=True)
        a, b = inv.investigate(p), inv.investigate(copy.deepcopy(p))
        assert json.dumps(a, sort_keys=True) == json.dumps(b, sort_keys=True)
        assert json.dumps(p, sort_keys=True) == before


def test_no_personal_information_in_any_result(world):
    db, packs = world
    blob = " ".join(json.dumps(inv.investigate(p)) for p in packs.values())
    for u in db.all("SELECT * FROM users"):
        for field in ("name", "phone", "email"):
            if u[field]:
                assert u[field] not in blob
    assert "@" not in blob and "+91" not in blob
    for p in packs.values():
        evidence.assert_clean(inv.investigate(p))
    with pytest.raises(ValueError):
        evidence.assert_clean({"summary": "mail supervisor.a@example.org"})
    leaky = inv.investigate(next(iter(packs.values())))
    leaky["caveats"].append("Contact +91-90000-00001 for details.")
    assert any("contact details" in e for e in inv.validate(leaky, next(iter(packs.values()))))
    leaky = inv.investigate(next(iter(packs.values())))
    leaky["hypotheses"][0]["text"] += " Ask supervisor.a@example.org."
    assert any("contact details" in e for e in inv.validate(leaky, next(iter(packs.values()))))


def test_result_text_contains_no_worker_codes_outside_the_pack(world):
    _, packs = world
    import re
    for p in packs.values():
        pack_blob = json.dumps(p)
        for code in set(re.findall(r"\b[WBHS]-[\d-]+\b", json.dumps(inv.investigate(p)))):
            assert code in pack_blob
