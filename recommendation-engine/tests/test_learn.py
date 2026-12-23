"""The AI changes a campaign's own rules, inside limits, and only suggests changes to the default rules. Made-up data, a pretend MDMS and a pretend AI."""
import copy
import json
import uuid
from types import SimpleNamespace as NS

import pytest
from conftest import RULES
from test_autofill import BASE, Fake

from engine import learn, ruleset
from engine.evaluate import plan_id

RID = "MISSED_CHILDREN"
OLD = next(r for r in RULES["rules"] if r["ruleId"] == RID)


class AI:
    """Gives the prepared changes and counts the calls."""
    def __init__(self, *changes):
        self.changes, self.asked = [dict(zip(("ruleId", "field", "value", "why"), c, strict=True)) for c in changes], []
        self.beta = NS(messages=NS(create=self.create))

    def create(self, **k):
        self.asked.append(json.loads(k["messages"][0]["content"]))
        return NS(stop_reason="end_turn", usage=NS(input_tokens=1000, output_tokens=100), content=[NS(type="text", text=json.dumps({"changes": self.changes}))])


@pytest.fixture
def world(pg):
    m = Fake(copy.deepcopy(BASE), copy.deepcopy(RULES))

    def answers(n=6, day="2026-02-13", rule=OLD, decision="REJECTED", code="UNSUITABLE_ACTION", version=None, campaign="camp-1", facilities=6, reason="Families are in the fields until evening"):
        for i in range(n):
            rid, fac = str(uuid.uuid4()), f"IN_X_1_1_{i % facilities}"
            pg.execute("INSERT INTO nba.recommendation (recommendation_id, tenant_id, campaign_number, campaign_type, day, campaign_day, facility, rule_id, rule_version, severity, rank, areas, area_names, workers, children, issue, detail, evidence, action, standard_action, score_parts, action_by, "
                       "source, plan_id, penalty, days_in_a_row, run_id) VALUES (%s, 'kb', %s, 'AZT', %s, 2, %s, %s, %s, 'medium', 1, '{}', '{}', '{}', 0, 'i', 'd', '{}', 'a', 'a', '{}', 'rule', 'rule', %s, 0, 1, %s)",
                       (rid, campaign, day, fac, rule["ruleId"], version or rule["version"], plan_id({"id": "standard", **rule}), str(uuid.uuid4())))
            pg.execute("INSERT INTO nba.decision (decision_id, recommendation_id, campaign_number, question, decision, shown_action, reason_code, reason, decided_by, decided_by_role, decided_at) SELECT %s, recommendation_id, campaign_number, question, %s, 'a', %s, %s, 'u' || %s, 'r', now() FROM nba.recommendation WHERE recommendation_id = %s",
                       (str(uuid.uuid4()), decision, code, reason, rid, rid))

    def go(ai, day="2026-02-14", campaign="camp-1", **k):
        return learn.learn(m, pg, campaign, day, "claude-opus-5-6", lambda: ai, **k)
    own = lambda c="camp-1": m.records(campaignNumber=c)[0]["data"]
    return NS(mdms=m, pg=pg, answers=answers, go=go, own=own, rule=lambda c="camp-1": next(r for r in own(c)["rules"] if r["ruleId"] == RID))


NEW = "Visit these households after 17:00 with the list of children. Start with {places}."
TEXT = (RID, "planOfAction", NEW.replace("17:00", "sunset"), "6 supervisors said that families are in the fields until evening")


def test_the_campaigns_rules_change_and_the_default_only_gets_a_suggestion(world):
    world.answers()
    ai = AI(TEXT)
    out = world.go(ai)
    assert [(c["rule_id"], c["field"], c["answers"], c["facilities"]) for c in out["changed"]] == [(RID, "planOfAction", 6, 6)] and out["version"] == RULES["version"] + 1
    assert world.rule()["planOfAction"] == TEXT[2] and world.rule()["changeNote"].startswith("AI, 2026-02-14: 6 supervisors")
    assert world.own("DEFAULT") == BASE                                     # the default is for the campaign manager
    s = world.pg.execute("SELECT * FROM nba.rule_suggestion").fetchall()
    assert [(r["campaign_type"], r["rule_id"], r["suggested_value"], r["campaigns"]) for r in s] == [("AZT", RID, TEXT[2], 1)]
    assert world.pg.execute("SELECT campaign_number, from_version, to_version, why FROM nba.rule_change").fetchall() == [{"campaign_number": "camp-1", "from_version": 1, "to_version": 2, "why": TEXT[3]}]
    assert {r["ruleId"]: r["version"] for r in world.own()["rules"] if r["version"] != 1} == {RID: 2}      # only this rule is asked again
    sheet = ai.asked[0]["rules"]
    assert [r["ruleId"] for r in sheet] == [RID] and sheet[0]["supervisors"]["by_plan"][0]["reasons"] == {"UNSUITABLE_ACTION": 6}
    # the campaign manager takes it over into the default rules: nothing is left to suggest
    d = world.own("DEFAULT")
    next(r for r in d["rules"] if r["ruleId"] == RID)["planOfAction"] = TEXT[2]
    world.mdms.save(d)
    world.go(AI(), day="2026-02-15")
    assert world.pg.execute("SELECT * FROM nba.rule_suggestion").fetchall() == []


def test_one_answer_never_pushes_a_rule_twice(world):
    world.answers(code="OTHER_PRIORITY")
    assert world.go(AI((RID, "severity", "low", "other problems were more important")))["changed"] and world.rule()["severity"] == "low"
    again = AI((RID, "severity", "medium", "back"))
    assert not world.go(again)["changed"] and not world.go(again, day="2026-02-15")["changed"] and again.asked == []     # same day; next day without a new answer
    world.answers(day="2026-02-14", version=2)
    assert world.go(again, day="2026-02-15")["changed"] and world.rule()["severity"] == "medium"


def test_two_changes_of_one_rule_are_one_new_version(world):
    world.answers()
    assert len(world.go(AI(TEXT, (RID, "severity", "low", "less important")))["changed"]) == 2 and world.rule()["version"] == 2


def test_few_answers_or_few_facilities_are_not_enough(world):
    world.answers(4)
    world.answers(9, rule=RULES["rules"][1], facilities=2)
    ai = AI(TEXT)
    assert world.go(ai)["changed"] == [] and ai.asked == [] and world.own() == RULES


def test_what_the_manager_set_back_is_not_changed_again(world):
    world.answers()
    world.go(AI(TEXT))
    mine = world.own()
    next(r for r in mine["rules"] if r["ruleId"] == RID).update(planOfAction="The manager's own plan for these households.", version=3)
    world.mdms.save({**mine, "version": mine["version"] + 1})
    world.answers(day="2026-02-14", version=3)
    out = world.go(AI(TEXT), day="2026-02-15")
    assert out["changed"] == [] and "manager" in out["refused"][0]["refused"] and world.rule()["planOfAction"].startswith("The manager's own")


def test_manager_edits_at_the_same_moment_are_kept(world):
    world.answers()
    ai = AI(TEXT)
    real = ai.create
    def slow(**k):
        world.mdms.save({**world.own(), "version": 50})
        return real(**k)
    ai.beta.messages.create = slow
    with pytest.raises(RuntimeError, match="campaign manager changed"):
        world.go(ai)
    assert world.own()["version"] == 50 and world.pg.execute("SELECT * FROM nba.rule_change").fetchall() == []


def test_dry_run_and_no_answer_change_nothing(world):
    world.answers()
    assert world.go(AI(TEXT), dry_run=True)["changed"] and world.own() == RULES
    world.pg.execute("TRUNCATE nba.ai_answer")
    broken = AI()
    broken.beta.messages.create = lambda **k: (_ for _ in ()).throw(TimeoutError())
    with pytest.raises(RuntimeError, match="no answer: TimeoutError"):
        world.go(broken)
    assert world.own() == RULES


@pytest.mark.parametrize("field, new, why", [
    ("params.min_count", "21", "may not be changed"), ("params.latest_start", "12:30", "may not be changed"),
    ("severity", "critical", "not one of"), ("enabled", "false", "may not be changed"), ("planOfAction.none", "Go there tomorrow morning.", "may not be changed"),
    ("planOfAction", "Visit 40 households tomorrow.", "new number"), ("planOfAction", "Ask {who} to visit {spare_team} first.", "placeholder"), ("planOfAction", "Visit them at {places tomorrow morning.", "placeholder"),
    ("planOfAction", "Give each child a second dose tomorrow.", "medicine"), ("planOfAction", "Call +234 803 555 0199 tomorrow morning.", "phone"), ("planOfAction", OLD["planOfAction"], "no change")])
def test_what_the_ai_may_not_do(field, new, why):
    assert why in learn.refused(OLD, learn.may_change(OLD, OLD), field, new, [])[1]


def test_severity_moves_one_step_and_critical_belongs_to_people():
    ai_did = lambda new: [{"rule_id": RID, "field": "severity", "old_value": "", "new_value": new}]
    at = lambda now, default="medium": learn.may_change({**OLD, "severity": now}, {**OLD, "severity": default}, ai_did(now)).get("severity")
    assert at("medium") == ["high", "low"] and at("low") == ["medium"] and at("low", "high") == ["medium"] and at("high", "low") == ["medium"]
    assert at("critical") is None and at("medium", "critical") is None


def test_the_ai_never_changes_a_limit():
    assert all(set(learn.may_change(r, r)) <= {"severity"} | set(learn._plans(r)) for r in BASE["rules"])


def test_every_rule_can_get_every_allowed_change():
    for r in BASE["rules"]:
        may = learn.may_change(r, r)
        for f, m in may.items():
            new = copy.deepcopy(BASE)
            learn.put(next(x for x in new["rules"] if x["ruleId"] == r["ruleId"]), f, m[-1] if m != "text" else "A new plan of action.")
            assert ruleset.check(new) and learn.value(next(x for x in new["rules"] if x["ruleId"] == r["ruleId"]), f) == (m[-1] if m != "text" else "A new plan of action.")
