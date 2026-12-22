"""What supervisors said about earlier recommendations, and the penalty that comes from it.
With no feedback the penalty is 0 and the campaign's rules decide alone. It grows only as supervisors reject or change a plan."""
import re
from collections import Counter

NEAR = {"facility": 3, "area": 2, "other": 1}          # feedback from the same facility counts most, then the same LGA
BAD = {"REJECTED": 1.0, "CHANGED": 0.5, "ACCEPTED": 0.0}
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

    def __init__(self, rows=(), settings=None):
        self.set = settings or {"startSlowly": 10, "changePlanAbove": 0.5, "examplesForAi": 3}
        self.by_rule = {}
        for r in rows:
            self.by_rule.setdefault(r["rule_id"], []).append(r)

    @staticmethod
    def _near(r, facility):
        return "facility" if r["facility"] == facility else "area" if _lga(r["facility"]) == _lga(facility) else "other"

    def penalty(self, rule, facility, plan=None) -> float:
        """0 = trusted, near 1 = almost always rejected. startSlowly = how much feedback is needed before it counts."""
        n = bad = 0.0
        for r in self.by_rule.get(rule, []):
            if plan is None or r["plan_id"] == plan:
                w = NEAR[self._near(r, facility)]
                n += w; bad += w * BAD[r["decision"]]
        return round(bad / (n + self.set["startSlowly"]), 2) if n else 0.0

    def choose(self, rule, facility, plans: list[dict]) -> tuple[dict, float]:
        """The first plan that fits and is not mostly rejected. If all are, the least rejected one."""
        scored = [(p, self.penalty(rule, facility, p["id"])) for p in plans]
        return next((x for x in scored if x[1] < self.set["changePlanAbove"]), min(scored, key=lambda x: x[1]))

    def for_ai(self, rule, facility) -> dict | None:
        rows = self.by_rule.get(rule)
        if not rows:
            return None
        order = list(NEAR)
        told = sorted((r for r in rows if r["reason"] or r["final_action"]), key=lambda r: order.index(self._near(r, facility)))   # sorted() keeps newest first
        known = [r for r in rows if r["decision"] != "REJECTED" and r["solved_next_day"] is not None]
        return {"decisions": dict(Counter(r["decision"].lower() for r in rows)), "penalty": self.penalty(rule, facility),
                "followed_and_problem_gone_next_day": f"{sum(r['solved_next_day'] for r in known)} of {len(known)}" if known else None,
                "examples": [{"where": WHERE[self._near(r, facility)], "day": str(r["day"]), "recommended": clean(r["recommended_action"]), "decision": r["decision"].lower(),
                              "reason": clean(r["reason"]), "supervisor_did": clean(r["final_action"]) if r["final_action"] != r["recommended_action"] else "",
                              "problem_gone_next_day": r["solved_next_day"]} for r in told[:int(self.set["examplesForAi"])]]}


def load(pg_url: str, campaign_type: str, day: str, settings: dict) -> Feedback:
    """Only days before this one: a replay must not see the future."""
    import psycopg
    from psycopg.rows import dict_row
    with psycopg.connect(pg_url, row_factory=dict_row, connect_timeout=10) as pg:
        if not pg.execute("SELECT to_regclass('nba.penalty_input') AS t").fetchone()["t"]:
            return Feedback(settings=settings)            # the app service has not started yet: no feedback so far
        return Feedback(pg.execute(
            "SELECT rule_id, plan_id, facility, day, decision, recommended_action, final_action, reason, solved_next_day FROM nba.penalty_input "
            "WHERE campaign_type = %s AND day < %s AND decision <> 'NO_RESPONSE' ORDER BY day DESC, decided_at DESC LIMIT 20000", (campaign_type, day)).fetchall(), settings)
