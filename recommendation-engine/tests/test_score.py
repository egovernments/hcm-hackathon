"""Priority, penalty and what the supervisors' feedback changes. The numbers come from the product specification."""
import copy

from conftest import DAY, FAC, RULES, data
from test_rules import OLD, coverage, name, rows

from engine import evaluate, score
from engine.feedback import Feedback

SET = RULES["penalty"]


def full(plan, rule="COVERAGE_BELOW_PLAN", rules=RULES):
    r = next(x for x in rules["rules"] if x["ruleId"] == rule)
    return next(evaluate.plan_id(v) for v in r.get("plansByCause", []) + [{**r, "id": "standard"}] if v["id"] == plan)


def decided(decision, n=1, facility=FAC, plan="standard", rule="COVERAGE_BELOW_PLAN", code="UNSUITABLE_ACTION", **k):
    return [{"rule_id": rule, "plan_id": plan, "facility": facility, "day": "2026-02-13", "decision": decision, "recommended_action": "Do A", "team_names": [], "action_by": "rule", "final_action": None, "reason": None,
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
    assert p([]) > p(decided("REJECTED")) > p(decided("REJECTED", 3)) > p(decided("REJECTED", 9)) > 0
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
    assert row(decided("SUGGESTED", plan=plan, code=None), decided("REJECTED", plan=plan, code="NO_RESOURCES")) == ("high", 100, "not-reached-and-more-time")      # a suggestion does not take the rejection back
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
    f = fb(decided("REJECTED", facility="IN_Y_9_1_1", reason="far"), decided("ACCEPTED", reason="Call Team 1a2b3c4d on +91 98765 43210, x@y.org", final_action="Sent a boat", solved_next_day=True))
    r, F = rows(data(given=200), fb=f)
    past = evaluate.fact_sheet(FAC, r, F, DAY, f)["past_feedback"]["COVERAGE_BELOW_PLAN"]
    assert past["decisions"] == {"rejected": 1, "accepted": 1} and past["followed_and_problem_gone_next_day"] == "1 of 1"
    first = past["examples"][0]
    assert first["where"] == "this facility" and first["supervisor_suggests"] == "Sent a boat" and first["reason"] == "Call a team on [removed], [removed]"
