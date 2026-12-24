"""What one team may be shown about another. A duplicate-beneficiary match can span two teams: the team that owns the flag
learns that a matching record may exist, but not whose it is, which household, when or where. The campaign manager sees all teams.
Stored flag evidence stays complete; this is applied to what is read out."""
from .db import jl


def team_worker_ids(db, team_ids):
    if not team_ids:
        return set()
    ph = ",".join("?" * len(team_ids))
    return {r["id"] for r in db.all(f"SELECT id FROM workers WHERE team_id IN ({ph})", list(team_ids))}


def redact_evidence(db, rule_id, evidence, team_ids):
    """Flag evidence as these teams may see it. A worker who cannot be placed in one of them is treated as another team's."""
    if rule_id != "DUPLICATE_BENEFICIARY" or not evidence:
        return evidence
    allowed = team_worker_ids(db, team_ids)
    own = [d for d in evidence.get("deliveries", []) if d.get("worker") in allowed]
    if len(own) == len(evidence.get("deliveries", [])):
        return evidence
    ids = {d.get("id") for d in own}
    return {"beneficiary": evidence.get("beneficiary"), "cycle": evidence.get("cycle"), "deliveries": own,
            "points": [p for p in evidence.get("points", []) if p.get("id") in ids], "cross_team_match": True}


def is_cross_team(db, flag):
    """True if the flag's evidence names a delivery from outside the flag's own team."""
    ev = jl(flag["evidence"])
    return redact_evidence(db, flag["rule_id"], ev, [flag["team_id"]]) is not ev
