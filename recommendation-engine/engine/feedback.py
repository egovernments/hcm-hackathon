"""What supervisors said about earlier recommendations, and how suitable a plan is because of it.
Without feedback every plan is equally suitable, so the campaign's rules decide alone. Only "this action is not suitable" counts against a plan:
no vehicle, wrong time or wrong data says nothing about the plan itself."""
import re
from collections import Counter
from datetime import date, timedelta

NEAR = {"facility": 1, "area": 2 / 3, "other": 1 / 3}      # feedback from the same facility counts most, then the same LGA
BAD = {"REJECTED": 1.0, "CHANGED": 0.5}                    # with the reason UNSUITABLE_ACTION
WHERE = {"facility": "this facility", "area": "same LGA", "other": "another LGA"}
_PRIVATE = re.compile(r"\S+@\S+|\+?\d[\d \-]{6,}\d|https?://\S+")
_TEAM_ID = re.compile(r"\bTeam [0-9a-f]{8}\b")


def clean(text, limit=200) -> str:
    """Supervisors type freely: take out phone numbers, mail addresses and worker ids before the AI reads it."""
    return _TEAM_ID.sub("a team", _PRIVATE.sub("[removed]", " ".join((text or "").split())))[:limit]


def _lga(code):
    return "_".join(code.split("_")[:3])


class Feedback:
    """rows: earlier recommendations of the same campaign type with a decision, newest first (table nba.penalty_input)."""

    def __init__(self, rows, settings, day=None):
        self.set, self.by_rule = settings, {}
        self.yesterday = str(date.fromisoformat(day) - timedelta(days=1)) if day else ""
        for r in rows:
            self.by_rule.setdefault(r["rule_id"], []).append(r)

    @staticmethod
    def _near(r, facility):
        return "facility" if r["facility"] == facility else "area" if _lga(r["facility"]) == _lga(facility) else "other"

    def suitability(self, rule, facility, plan) -> float:
        """Share of supervisors who find the plan suitable. startGood and startBad are what we assume before the first answer."""
        good, bad = self.set["startGood"], self.set["startBad"]
        for r in self.by_rule.get(rule, []):
            if r["plan_id"] == plan and (r["decision"] == "ACCEPTED" or r["reason_code"] == "UNSUITABLE_ACTION"):
                w, b = NEAR[self._near(r, facility)], BAD.get(r["decision"], 0)
                good += w * (1 - b); bad += w * b
        return good / (good + bad)

    def last(self, rule, facility, plan) -> dict | None:
        """The newest answer of this facility about this plan."""
        return next((r for r in self.by_rule.get(rule, []) if r["plan_id"] == plan and r["facility"] == facility), None)

    def for_ai(self, rule, facility) -> dict | None:
        rows = self.by_rule.get(rule)
        if not rows:
            return None
        order = list(NEAR)
        told = sorted((r for r in rows if r["reason_code"] or r["reason"] or r["final_action"]), key=lambda r: order.index(self._near(r, facility)))   # sorted() keeps newest first
        known = [r for r in rows if r["decision"] != "REJECTED" and r["solved_next_day"] is not None]
        return {"decisions": dict(Counter(r["decision"].lower() for r in rows)), "reasons": dict(Counter(r["reason_code"] for r in rows if r["reason_code"])),
                "followed_and_problem_gone_next_day": f"{sum(r['solved_next_day'] for r in known)} of {len(known)}" if known else None,
                "examples": [{"where": WHERE[self._near(r, facility)], "day": str(r["day"]), "recommended": clean(r["recommended_action"]), "decision": r["decision"].lower(), "reason_code": r["reason_code"],
                              "reason": clean(r["reason"]), "supervisor_did": clean(r["final_action"]) if r["final_action"] != r["recommended_action"] else "",
                              "problem_gone_next_day": r["solved_next_day"]} for r in told[:int(self.set["examplesForAi"])]]}


def load(pg_url: str, campaign_type: str, day: str, settings: dict) -> Feedback:
    """Only days before this one: a replay must not see the future."""
    import psycopg
    from psycopg.rows import dict_row
    with psycopg.connect(pg_url, row_factory=dict_row, connect_timeout=10) as pg:
        if not pg.execute("SELECT to_regclass('nba.penalty_input') AS t").fetchone()["t"]:
            return Feedback([], settings)                  # the app service has not started yet: no feedback so far
        return Feedback(pg.execute(
            "SELECT rule_id, plan_id, facility, day, decision, recommended_action, final_action, reason_code, reason, solved_next_day FROM nba.penalty_input "
            "WHERE campaign_type = %s AND day < %s AND decision <> 'NO_RESPONSE' ORDER BY day DESC, decided_at DESC LIMIT 20000", (campaign_type, day)).fetchall(), settings, day)
