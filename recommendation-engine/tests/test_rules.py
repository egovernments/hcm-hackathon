import copy
import json

import pytest
from conftest import DAY, FAC, RULES, area, data, worker
from engine import evaluate, facts, ruleset, score
from engine.feedback import Feedback

SET = RULES["penalty"]


def rows(d, rules=RULES, previous=None, fb=None, day=DAY):
    s, F = evaluate.signals(d, rules, day)
    return evaluate.actions(s, F, rules, previous or {}, fb), F


def name(r):
    return r["plan_id"].rsplit("-", 1)[0]          # without the mark of the plan's text


def full(plan, rule="COVERAGE_BELOW_PLAN", rules=RULES):
    r = next(x for x in rules["rules"] if x["ruleId"] == rule)
    return next(evaluate.plan_id(v) for v in r.get("plansByCause", []) + [{**r, "id": "standard"}] if v["id"] == plan)


def got(d, **k):
    return [(r["rule"], r["severity"], name(r)) for r in rows(d, **k)[0]]


def test_quiet_day_has_no_issues():
    assert got(data()) == []


@pytest.mark.parametrize("change,rule,severity", [
    ({"given": 239}, "COVERAGE_BELOW_PLAN", "medium"), ({"given": 200}, "COVERAGE_BELOW_PLAN", "high"), ({"given": 170}, "COVERAGE_BELOW_PLAN", "critical"),
    ({"area_day": [area(refused=5)]}, "REFUSALS_TODAY", "medium"),
    ({"area_total": [{"project_id": "p", "area": FAC + "_1", "given": 300, "visits": 300, "refused": 15}]}, "REFUSALS_TO_DATE", "medium"),
    ({"worker_day": [worker(first_given="12:01")]}, "LATE_FIRST_DELIVERY", "low"), ({"worker_day": [worker(burst_minutes=5)]}, "MANY_ENTRIES_PER_MINUTE", "medium"),
    ({"worker_day": [worker(burst_minutes=10)]}, "MANY_ENTRIES_PER_MINUTE", "high"), ({"worker_day": [worker(outside=5)]}, "OUTSIDE_ASSIGNED_AREA", "medium"),
    ({"worker_day": [worker(lag_hours=24.1)]}, "LATE_SYNC", "low"), ({"repeats": 10}, "REPEAT_DELIVERIES", "medium"), ({"repeats": 50}, "REPEAT_DELIVERIES", "high"),
    ({"missed": [{"project_id": "p", "area": "", "missed": 20, "registered": 400}]}, "MISSED_CHILDREN", "medium"),
    ({"missed": [{"project_id": "p", "area": "", "missed": 50, "registered": 400}]}, "MISSED_CHILDREN", "high"),
    ({"stock": [{"project_id": "p", "product": "AZM", "moved": 100, "wasted": 4, "short": 2}]}, "STOCK_WASTAGE", "medium"),
    ({"stock_count": [{"project_id": "p", "store": "f", "product": "AZM", "counted": 80, "expected": 100}]}, "STOCK_RECON_GAP", "medium")])
def test_each_rule_and_its_severity(change, rule, severity):
    r = rows(data(**change), rules={**RULES, "rules": [{**x, "lowerWhenCommon": 1} for x in RULES["rules"]]})[0]
    assert [(x["rule"], x["severity"]) for x in r] == [(rule, severity)]


def test_at_the_limit_does_not_fire():
    assert got(data(given=240, repeats=9, area_day=[area(refused=4)], worker_day=[worker(burst_minutes=4, outside=4, lag_hours=24, first_given="12:00")])) == []


def test_day_one_is_too_early_for_coverage():
    assert got(data(given=20, day="2026-02-12"), day="2026-02-12") == []


OLD = [{f"{FAC}_1": 90, f"{FAC}_2": 300, f"{FAC}_3": 49}, {f"{FAC}_1": 90, f"{FAC}_2": 210, f"{FAC}_3": 90}]


def test_community_never_reached_uses_the_lower_round_and_the_last_day_is_critical():
    r = rows(data(history=OLD))[0]
    assert rows(data(history=OLD + [{}]))[0] == r                                                             # an earlier round without data
    assert [(x["rule"], x["severity"], x["areas"], x["children"]) for x in r] == [("NO_DELIVERIES", "high", [FAC + "_2"], 210)]
    d4 = "2026-02-15"
    assert rows(data(given=390, history=OLD, day=d4), day=d4)[0][0]["severity"] == "critical"
    assert rows(data(given=400, history=OLD, day=d4), day=d4)[0][0]["severity"] == "low"             # target already met


def coverage(d, **k):
    return next(r for r in rows(d, **k)[0] if r["rule"] == "COVERAGE_BELOW_PLAN")


def test_coverage_plan_follows_the_cause():
    assert name(coverage(data(given=200, history=OLD))) == "not-reached"                                  # 210 of the 133 left
    team = [worker(), worker(worker="bbbbbbbb-2", given=20, visits=20)]
    r = coverage(data(given=200, history=OLD, worker_day=team))
    assert name(r) == "not-reached-with-free-team" and "Team bbbbbbbb" in r["action"]
    assert name(coverage(data(given=800, target=2000, history=OLD))) == "not-reached-and-more-time"
    assert name(coverage(data(given=200))) == "standard"


def test_a_problem_seen_everywhere_is_low():
    r = rows(data(worker_day=[worker(lag_hours=30)]), previous={(FAC, "LATE_SYNC", FAC + "_1", "aaaaaaaa-1"): 3})[0][0]
    assert r["severity"] == "low" and "not only a local problem" in r["detail"]


def test_widespread_does_not_hide_a_rule_without_that_setting():
    late = data(given=170, area_day=[], worker_day=[])                # no record has arrived yet today
    assert coverage(late)["severity"] == "critical"


def test_many_teams_become_one_row():
    r = rows(data(worker_day=[worker(worker=f"{c * 8}-x", burst_minutes=6, burst_records=30) for c in "abcd"]))[0]
    assert len(r) == 1 and r[0]["issue"].startswith("4 teams") and r[0]["children"] == 120 and "and 1 more" in r[0]["detail"]


def evening(synced=3, waiting=1, given=190, **k):
    """18:00 on day 3: 190 children up to yesterday, 10 of today's have arrived."""
    d = data(given=given, day="2026-02-13", worker_day=[worker(given=10, visits=10), worker(worker="bbbbbbbb-2", given=2, visits=2)], **k)
    d["facility_day"].append({"project_id": "p", "day": DAY, "given": 10, "children_today": 10, "repeats": 0})
    team = lambda i, day: {"worker": f"{i}{'c' * 7}-x", "project_id": "p", "last_sync": day}
    return {**d, "partial": True, "team_sync": [team(i, DAY) for i in range(synced)] + [team(9 - i, "2026-02-13") for i in range(waiting)]}


def test_evening_list_judges_coverage_up_to_yesterday():
    r, F = rows(evening())
    assert r == [] and F[FAC]["coverage"] == 47.5                       # 190 of 400, plan of yesterday is 50%
    r, F = rows(evening(given=150, history=OLD))
    assert [(x["rule"], x["severity"], name(x)) for x in r] == [("COVERAGE_BELOW_PLAN", "medium", "standard")]      # day 2 data: not enough for high
    assert "Counted up to yesterday" in r[0]["detail"] and "150 of 400" in r[0]["detail"]
    s = evaluate.fact_sheet(FAC, r, F, DAY)
    assert evaluate.summary(s, r).startswith("Up to yesterday 150 of 400 children were reached (37.5%), the plan was 50%.") and s["complete_up_to"] == "yesterday"


def test_no_coverage_alarm_where_teams_have_not_synced():
    r, F = rows(evening(synced=2, waiting=2, given=10, history=OLD, missed=[{"project_id": "p", "area": "", "missed": 90, "registered": 100}]))
    assert [(x["rule"], x["severity"]) for x in r] == [("TEAMS_NOT_SYNCED", "high")] and F[FAC]["coverage"] is None
    assert r[0]["issue"] == "2 of 4 teams have not synced today" and "Team 8ccccccc, Team 9ccccccc to sync now" in r[0]["action"]
    s = evaluate.fact_sheet(FAC, r, F, DAY)
    assert "ccccccc" not in json.dumps(s) and s["teams_not_synced_today"] == ["Team A", "Team B"] and "First step: Ask" in evaluate.summary(s, r)


def test_first_evening_has_no_coverage_yet():
    d = evening()
    d["facility_day"] = [{"project_id": "p", "day": "2026-02-12", "given": 10, "children_today": 10, "repeats": 0}]
    r, F = rows(d, day="2026-02-12")
    assert r == [] and F[FAC]["coverage"] is None and evaluate.summary(evaluate.fact_sheet(FAC, r, F, "2026-02-12"), r).startswith("First day")


def decided(decision, n=1, facility=FAC, plan="standard", rule="COVERAGE_BELOW_PLAN", code="UNSUITABLE_ACTION", **k):
    return [{"rule_id": rule, "plan_id": plan, "facility": facility, "day": "2026-02-13", "decision": decision, "recommended_action": "Do A", "final_action": None, "reason": None,
             "reason_code": None if decision == "ACCEPTED" else code, "solved_next_day": None, **k} for _ in range(n)]


def fb(*rows_):
    return Feedback([r for x in rows_ for r in x], SET, DAY)


def test_numbers_of_the_product_specification():
    """Its worked examples: priority (sample equation, 7.1), plan score (7.2), suitability (7.5)."""
    assert [score.priority("high", 20 / 15, d, SET) for d in (1, 2, 3, 4, 5)] == [80, 88, 96, 100, 100]
    assert [score.priority(*x, SET) for x in (("high", 12 / 10, 1), ("high", 5 / 4, 1), ("medium", 0.15 / 0.10, 1), ("low", 30 / 60, 1), ("high", 18 / 15, 2))] == [72, 75, 45, 5, 79.2]
    u = lambda need, effect, hours: score.plans([{"id": "a", "effect": effect, "teamHours": hours}], need, "high", "R", FAC, fb(), {}, SET)[0]["score"]
    assert [u(80, 0.5, 4), u(80, 0.25, 1), u(75, 0.6, 3), u(75, 0.2, 1)] == [26, 15, 34, 10]
    a = decided("ACCEPTED", 16) + decided("REJECTED", 4)
    assert fb(a).suitability("COVERAGE_BELOW_PLAN", FAC, "standard") == 0.8
    assert round(fb(a, decided("REJECTED", 5)).suitability("COVERAGE_BELOW_PLAN", FAC, "standard"), 4) == 0.6667
    assert fb(a, decided("REJECTED", 5, code="NO_RESOURCES")).suitability("COVERAGE_BELOW_PLAN", FAC, "standard") == 0.8


def test_size_of_each_problem_starts_at_its_limit():
    P = {r["ruleId"]: r["params"] for r in RULES["rules"]}
    at = {"COVERAGE_BELOW_PLAN": {"plan": 50, "given": 160, "target": 400}, "NO_DELIVERIES": {"missing": 50}, "MISSED_CHILDREN": {"missed": 20, "registered": 400}, "REFUSALS_TODAY": {"refused": 5, "visits": 50},
          "REFUSALS_TO_DATE": {"refused": 15, "visits": 300}, "REPEAT_DELIVERIES": {"repeats": 10, "children": 200}, "MANY_ENTRIES_PER_MINUTE": {"minutes": 5}, "OUTSIDE_ASSIGNED_AREA": {"outside": 5, "visits": 100},
          "LATE_FIRST_DELIVERY": {"first": "13:00", "limit": "12:00"}, "LATE_SYNC": {"hours": 24}, "STOCK_WASTAGE": {"lost": 5, "moved": 100}, "STOCK_RECON_GAP": {"gap": 20, "expected": 200}, "TEAMS_NOT_SYNCED": {}}
    assert {k: round(score.size(k, at[k], P[k]), 6) for k in P} == dict.fromkeys(P, 1)


def test_without_feedback_the_first_plan_that_fits_wins():
    for r in RULES["rules"]:
        ids = [{"id": x["id"], "effect": x["effect"], "teamHours": x["teamHours"]} for x in r.get("plansByCause", [])] + [{"id": "standard", "effect": r["effect"], "teamHours": r["teamHours"]}]
        for i in range(len(ids)):
            for need in range(30, 101):              # a medium problem starts at 30
                assert score.plans(ids[i:], need, "medium", r["ruleId"], FAC, fb(), {}, SET)[0]["id"] == ids[i]["id"], (r["ruleId"], ids[i]["id"], need)


def test_only_an_unsuitable_plan_loses_and_near_feedback_counts_most():
    p = lambda r: fb(r).suitability("COVERAGE_BELOW_PLAN", FAC, "standard")
    assert p([]) == 0.8 < p(decided("ACCEPTED", 9))
    assert p([]) > p(decided("CHANGED")) > p(decided("REJECTED")) > p(decided("REJECTED", 3)) > p(decided("REJECTED", 9)) > 0
    assert p(decided("REJECTED", facility="IN_Y_9_1_1")) > p(decided("REJECTED", facility="IN_X_1_2_2")) > p(decided("REJECTED"))
    assert all(p(decided("REJECTED", 9, code=c)) == 0.8 for c in score.REASONS if c != "UNSUITABLE_ACTION")


def test_feedback_changes_the_plan_but_never_the_severity_or_priority():
    d, other = data(given=200, history=OLD), "IN_X_1_2_2"
    row = lambda *f, **k: (lambda r: (r["severity"], r["priority"], name(r)))(coverage(d, fb=fb(*f), **k))
    plan = full("not-reached")
    assert row() == ("high", 100, "not-reached")
    assert row(decided("REJECTED", plan=plan)) == ("high", 100, "not-reached-and-more-time")                        # said by this facility: offer another plan
    assert row(decided("REJECTED", facility="IN_Y_9_1_1", plan=plan)) == ("high", 100, "not-reached")                      # one voice from another LGA
    assert row(decided("REJECTED", 9, facility=other, plan=plan)) == ("high", 100, "not-reached-and-more-time")      # said by many others
    assert row(decided("ACCEPTED", plan=plan), decided("REJECTED", plan=plan)) == ("high", 100, "not-reached")       # the newest answer comes first
    assert row(decided("REJECTED", plan=plan, code="NO_RESOURCES")) == ("high", 100, "not-reached-and-more-time")
    assert row(decided("REJECTED", plan=plan, code="NO_RESOURCES", day="2026-02-12")) == ("high", 100, "not-reached")       # two days ago: try again
    assert row(decided("REJECTED", plan=plan, code="ALREADY_DONE")) == ("high", 100, "not-reached")


def test_a_problem_stays_when_its_only_plan_is_rejected():
    d = data(missed=[{"project_id": "p", "area": FAC + "_1", "missed": 30, "registered": 100}])
    r, F = rows(d, fb=(f := fb(decided("REJECTED", rule="MISSED_CHILDREN", plan=full("standard", "MISSED_CHILDREN")))))
    assert [(x["rule"], name(x)) for x in r] == [("MISSED_CHILDREN", "standard")] and r[0]["plans"][0]["leftOut"]
    assert evaluate.fact_sheet(FAC, r, F, DAY, f)["issues"][0]["warning"] == "supervisors find it unsuitable"


def test_repeated_plan_and_wrong_time_cost_points_but_not_when_critical():
    fits = [{"id": "a", "effect": 0.5, "teamHours": 0}]
    p = lambda sev="high", n=0, f=(): score.plans(fits, 60, sev, "R", FAC, fb(f), {(FAC, "R", "a"): n}, SET)[0]["penalty"]
    late = decided("REJECTED", rule="R", plan="a", code="WRONG_TIME")
    assert [p(), p(n=1), p(n=2), p(f=late), p("critical", 2, late)] == [2, 4, 7, 7, 2]


def test_group_priority_is_the_highest_not_the_sum():
    d = data(given=170, missed=[{"project_id": "p", "area": FAC + "_1", "missed": 30, "registered": 500}])
    r = {x["rule"]: x for x in rows(d)[0]}
    assert r["MISSED_CHILDREN"]["priority"] < 40 and r["MISSED_CHILDREN"]["group_priority"] == r["COVERAGE_BELOW_PLAN"]["priority"] == 100


def test_new_plan_text_starts_without_the_old_penalty():
    d, old = data(given=200), fb(decided("REJECTED", 9, plan=full("standard")))
    new = copy.deepcopy(RULES)
    next(r for r in new["rules"] if r["ruleId"] == "COVERAGE_BELOW_PLAN")["planOfAction"] = "Meet the teams at 07:00."
    assert coverage(d, fb=old)["plans"][-1]["leftOut"] and coverage(d, fb=old, rules=new)["penalty"] == 2


def test_ai_gets_the_facts_of_the_plan_it_is_shown_and_feedback_on_its_own_suggestions():
    f = fb(decided("REJECTED", 8, plan="other-plan"), decided("REJECTED", rule="AI_SUGGESTION", plan="ai", reason="They have no phone"))
    r, F = rows(data(given=200, history=OLD), fb=f)
    sheet = evaluate.fact_sheet(FAC, r, F, DAY, f)
    i = next(x for x in sheet["issues"] if x["rule"] == "COVERAGE_BELOW_PLAN")
    assert i["suitability"] == 0.8 and i["priority"] == 100 and len(i["other_plans"]) == 2 and "warning" not in i
    assert sheet["past_feedback"]["COVERAGE_BELOW_PLAN"]["reasons"] == {"UNSUITABLE_ACTION": 8}
    assert sheet["past_feedback"]["AI_SUGGESTION"]["examples"][0]["reason"] == "They have no phone"


def test_ai_gets_feedback_without_private_details():
    f = fb(decided("REJECTED", facility="IN_Y_9_1_1", reason="far"), decided("CHANGED", reason="Call Team 1a2b3c4d on +91 98765 43210, x@y.org", final_action="Sent a boat", solved_next_day=True))
    r, F = rows(data(given=200), fb=f)
    past = evaluate.fact_sheet(FAC, r, F, DAY, f)["past_feedback"]["COVERAGE_BELOW_PLAN"]
    assert past["decisions"] == {"rejected": 1, "changed": 1} and past["followed_and_problem_gone_next_day"] == "1 of 1"
    first = past["examples"][0]
    assert first["where"] == "this facility" and first["supervisor_did"] == "Sent a boat" and first["reason"] == "Call a team on [removed], [removed]"


def test_fact_sheet_has_no_worker_ids():
    r, F = rows(data(worker_day=[worker(burst_minutes=6), worker(worker="bbbbbbbb-2", visits=0, given=0)]))
    s = evaluate.fact_sheet(FAC, r, F, DAY)
    assert "aaaaaaaa" not in json.dumps(s) and "Team A" in s["issues"][0]["standard_action"] and s["teams_with_no_record_today"] == ["Team B"] and "past_feedback" not in s


def test_names_replace_codes():
    assert evaluate.named(f"Go to {FAC}_2.", {FAC + "_2": "Lake Side"}) == "Go to Lake Side."


@pytest.mark.parametrize("break_it", [
    lambda r: r["rules"].pop(), lambda r: r["rules"][1]["params"].pop("min_target"), lambda r: r["rules"][1].update(severity="urgent"), lambda r: r["rules"].append(r["rules"][1]),
    lambda r: r["rules"][1]["params"].update(min_target="20"), lambda r: r.pop("startDate"), lambda r: r.pop("penalty"), lambda r: r["penalty"]["weights"].pop("low"), lambda r: r["penalty"].update(startGood=0, startBad=0), lambda r: r["rules"][1].pop("effect"), lambda r: r["rules"][1]["plansByCause"][0].update(effect=60), lambda r: r["rules"][1].update(planOfAction="Go to {village}"),
    lambda r: r["rules"][1]["levels"][0]["when"].update(colour_min=1), lambda r: r["rules"][1]["plansByCause"][0].pop("id"), lambda r: r["rules"][1].update(plan_of_action="x")])
def test_bad_rule_record_stops_the_run(break_it):
    r = copy.deepcopy(RULES)
    break_it(r)
    with pytest.raises(ruleset.RuleError):
        ruleset.check(r)


def test_sql_text_from_rules_is_escaped():
    assert facts.lit("a' OR 1=1 --") == "'a\\' OR 1=1 --'"


def test_what_counts_as_checked():
    rules = {"rules": [{"ruleId": "COVERAGE_BELOW_PLAN"}, {"ruleId": "LATE_SYNC"}, {"ruleId": "STOCK_WASTAGE", "enabled": False}]}
    look = lambda judged, partial: evaluate.checked({"judged": judged}, {"partial": partial}, rules, DAY)
    assert look(True, False) == {"COVERAGE_BELOW_PLAN": "2026-02-14", "LATE_SYNC": "2026-02-14"}
    assert look(True, True) == {"COVERAGE_BELOW_PLAN": "2026-02-13", "LATE_SYNC": "2026-02-14"} and look(False, True) == {}
