"""What supervisors said about earlier recommendations, and how suitable a plan is because of it.
Without feedback every plan is equally suitable, so the campaign's rules decide alone. Only "this action is not suitable" counts against a plan:
no vehicle, wrong time or wrong data says nothing about the plan itself. An answer to a text of the AI is only for the AI."""
import re
from collections import Counter
from datetime import date, timedelta

NEAR = {"facility": 1, "area": 2 / 3, "other": 1 / 3}      # feedback from the same facility counts most, then the same LGA
WHERE = {"facility": "this facility", "area": "same LGA", "other": "another LGA"}
_PRIVATE = re.compile(r"\S+@\S+|\+?\d[\d \-]{6,}\d|https?://\S+")
_TEAM_ID = re.compile(r"\bTeam [0-9a-f]{8}\b")


def clean(text, limit=200, teams=()) -> str:
    """Supervisors type freely: take out phone numbers, mail addresses, worker ids and the login names of `teams` before the AI reads it."""
    text = " ".join((text or "").split())
    if teams:
        text = re.sub(rf"(?<!\w)(?:{'|'.join(map(re.escape, sorted(teams, key=len, reverse=True)))})(?!\w)", "a team", text, flags=re.I)
    return _TEAM_ID.sub("a team", _PRIVATE.sub("[removed]", text))[:limit]


def logins(rows) -> set:
    return {name for r in rows for name in r["team_names"]}


def _lga(code):
    return "_".join(code.split("_")[:3])


class Feedback:
    """rows: earlier recommendations of the same campaign type with an answer, newest first (table nba.penalty_input)."""

    def __init__(self, rows, settings, day=None):
        self.set, self.by_rule, self.teams = settings, {}, logins(rows)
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
            if r["plan_id"] == plan and r["action_by"] == "rule" and (r["decision"] == "ACCEPTED" or r["reason_code"] == "UNSUITABLE_ACTION"):
                w, b = NEAR[self._near(r, facility)], r["decision"] == "REJECTED"
                good += w * (1 - b); bad += w * b
        return good / (good + bad)

    def last(self, rule, facility, plan) -> dict | None:
        """The newest answer of this facility about this plan. A suggestion alone neither accepts nor rejects it."""
        return next((r for r in self.by_rule.get(rule, []) if r["plan_id"] == plan and r["action_by"] == "rule" and r["facility"] == facility and r["decision"] != "SUGGESTED"), None)

    def for_ai(self, rule, facility) -> dict | None:
        rows = self.by_rule.get(rule)
        if not rows:
            return None
        order, safe = list(NEAR), lambda text: clean(text, teams=self.teams)
        told = sorted((r for r in rows if r["reason_code"] or r["reason"] or r["final_action"]), key=lambda r: order.index(self._near(r, facility)))   # sorted() keeps newest first
        known = [r for r in rows if r["decision"] == "ACCEPTED" and r["solved_next_day"] is not None]
        return {"decisions": dict(Counter(r["decision"].lower() for r in rows)), "reasons": dict(Counter(r["reason_code"] for r in rows if r["reason_code"])),
                "followed_and_problem_gone_next_day": f"{sum(r['solved_next_day'] for r in known)} of {len(known)}" if known else None,
                "examples": [{"where": WHERE[self._near(r, facility)], "day": str(r["day"]), "recommended": safe(r["recommended_action"]), **({"your_own_text": True} if r["action_by"] == "ai" else {}), "decision": r["decision"].lower(), "reason_code": r["reason_code"],
                              "reason": safe(r["reason"]), "supervisor_suggests": safe(r["final_action"]) if r["final_action"] != r["recommended_action"] else "",
                              "problem_gone_next_day": r["solved_next_day"]} for r in told[:int(self.set["examplesForAi"])]]}


def load(pg, campaign_type: str, day: str, settings: dict) -> Feedback:
    """Only days before this one: a replay must not see the future."""
    return Feedback(pg.execute(
        "SELECT rule_id, plan_id, facility, day, decision, recommended_action, final_action, reason_code, reason, solved_next_day, team_names, action_by FROM nba.penalty_input "
        "WHERE campaign_type = %s AND day < %s AND decision <> 'NO_RESPONSE' ORDER BY day DESC, decided_at DESC LIMIT 20000", (campaign_type, day)).fetchall(), settings, day)
