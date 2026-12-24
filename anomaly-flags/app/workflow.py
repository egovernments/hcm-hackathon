"""Flag workflow: review -> validation -> action -> closure. Every step is audited with who and when.
Nothing here changes anything about a worker: flags are signals to check."""
import math
import time

from .db import Db, jd, jl

TRANSITIONS = {
    "OPEN": {"IN_REVIEW", "DISMISSED"},
    "IN_REVIEW": {"VALIDATED", "DISMISSED"},
    "VALIDATED": {"ACTION_TAKEN"},
    "ACTION_TAKEN": {"CLOSED"},
}
TERMINAL = {"CLOSED", "DISMISSED", "SUPERSEDED"}
NOTE_REQUIRED = {"VALIDATED", "ACTION_TAKEN", "CLOSED"}
DISMISS_REASONS = {
    "OUTSIDE_AREA_LEGITIMATE": "Legitimate - community/border area not covered by the plan",
    "DEVICE_OR_NETWORK": "Device or network problem, data is otherwise fine",
    "DATA_ENTRY_ERROR": "Data entry error already corrected",
    "APPROVED_EXCEPTION": "Approved exception (e.g. supervisor-authorised change)",
    "DUPLICATE_FLAG": "Duplicate of another flag",
    "RULE_TOO_SENSITIVE": "Rule threshold too sensitive for this campaign",
    "OTHER": "Other (explain in note)",
}


MAX_LIST_ITEMS = 24
ACTS_ROLES = ("supervisor", "manager")       # who is responsible for the NEW flags of a rule


class WorkflowError(Exception):
    def __init__(self, msg, status=400):
        super().__init__(msg)
        self.status = status


def can_see(user, flag, db=None):
    """The manager, the person responsible for the flag, and (given `db`) the supervisor of the flag's team: a rule can make the
    manager responsible, and the supervisor must still see what is raised in their own team."""
    if user["role"] == "manager" or flag["supervisor_id"] == user["id"]:
        return True
    return db is not None and bool(db.one("SELECT 1 x FROM teams WHERE id=? AND supervisor_id=?", (flag["team_id"], user["id"])))


def transition(db: Db, flag_id, user, to, now, note=None, reason_code=None):
    with db.transaction():          # status, audit record and dismissal are stored together or not at all
        return _transition(db, flag_id, user, to, now, note, reason_code)


def _transition(db, flag_id, user, to, now, note, reason_code):
    f = db.one("SELECT * FROM flags WHERE id=?", (flag_id,))
    if not f or not can_see(user, f, db):        # same answer for "missing" and "not yours": no probing other teams
        raise WorkflowError("Flag not found", 404)
    if f["supervisor_id"] != user["id"]:
        raise WorkflowError("Only the person responsible for this flag can act on it", 403)
    frm = f["status"]
    if to not in TRANSITIONS.get(frm, set()):
        raise WorkflowError(f"Cannot move a flag from {frm} to {to}")
    note = (note or "").strip()
    if to == "DISMISSED":
        if reason_code not in DISMISS_REASONS:
            raise WorkflowError("A dismissal needs a reason: pick one of " + ", ".join(DISMISS_REASONS))
        if reason_code == "OTHER" and len(note) < 5:
            raise WorkflowError("Reason 'OTHER' needs a short explanation in the note")
    elif to in NOTE_REQUIRED and len(note) < 3:
        raise WorkflowError(f"A note is required to move to {to}")
    wall = time.time()
    # Compare-and-set on the status we validated against: two requests racing on the same flag (double click, two tabs) cannot
    # both win, and the loser writes neither a status change nor an audit row.
    if to in TERMINAL:
        cur = db.run("UPDATE flags SET status=?, closed_sim=?, closed_wall=? WHERE id=? AND status=?", (to, now, wall, flag_id, frm))
    else:
        cur = db.run("UPDATE flags SET status=? WHERE id=? AND status=?", (to, flag_id, frm))
    if cur.rowcount != 1:
        raise WorkflowError("This flag was just changed by someone else. Reload and try again.", 409)
    full_note = (f"[{reason_code}] " if to == "DISMISSED" else "") + note
    db.run("INSERT INTO audit(flag_id,ts_sim,ts_wall,actor,actor_role,action,from_status,to_status,note) VALUES(?,?,?,?,?,?,?,?,?)",
           (flag_id, now, wall, user["id"], user["role"], to, frm, to, full_note))
    if to == "DISMISSED":
        db.run("INSERT INTO dismissals(flag_id,rule_id,reason_code,note,actor,ts_sim,ts_wall,evidence) VALUES(?,?,?,?,?,?,?,?)",
               (flag_id, f["rule_id"], reason_code, note, user["id"], now, wall, f["evidence"]))
    return db.one("SELECT * FROM flags WHERE id=?", (flag_id,))


def comment(db, flag_id, user, now, note):
    f = db.one("SELECT * FROM flags WHERE id=?", (flag_id,))
    if not f or not can_see(user, f, db):
        raise WorkflowError("Flag not found", 404)
    if not note.strip():
        raise WorkflowError("Empty comment")
    db.run("INSERT INTO audit(flag_id,ts_sim,ts_wall,actor,actor_role,action,from_status,to_status,note) VALUES(?,?,?,?,?,?,?,?,?)",
           (flag_id, now, time.time(), user["id"], user["role"], "COMMENT", f["status"], f["status"], note.strip()))


def _validate_param(key, default, val):
    if isinstance(default, bool):
        if not isinstance(val, bool):
            raise WorkflowError(f"{key} must be true/false")
    elif isinstance(default, (int, float)):
        if isinstance(val, bool) or not isinstance(val, (int, float)) or not math.isfinite(val) or val < 0 or val > 100000:
            raise WorkflowError(f"{key} must be a non-negative number")
    elif isinstance(default, str):
        try:
            h, m = val.split(":")
            if not (0 <= int(h) < 24 and 0 <= int(m) < 60):          # explicit check, not `assert`: asserts vanish under python -O
                raise ValueError(val)
        except Exception:
            raise WorkflowError(f"{key} must be a time like 07:00")
    elif isinstance(default, list):
        if not isinstance(val, list) or not val or len(val) > MAX_LIST_ITEMS:
            raise WorkflowError(f"{key} must be a non-empty list of at most {MAX_LIST_ITEMS} items")
        for item in val:
            if not isinstance(item, dict) or set(item) != set(default[0]):      # exactly the known keys: nothing extra is stored
                raise WorkflowError(f"{key}: each item must have exactly the keys {', '.join(default[0])}")
            for k, d in default[0].items():
                _validate_param(f"{key}.{k}", d, item[k])


def update_rule(db: Db, rule_id, user, now, patch, default_params):
    """Edit a rule in config (no code change). Returns (before, after)."""
    if user["role"] != "manager":
        raise WorkflowError("Only the campaign manager can change rules", 403)
    r = db.one("SELECT * FROM rules WHERE id=?", (rule_id,))
    if not r:
        raise WorkflowError("Rule not found", 404)
    before = {"enabled": bool(r["enabled"]), "severity": r["severity"], "params": jl(r["params"]), "notify": jl(r["notify"]),
              "acts_role": r["acts_role"]}
    after = dict(before)
    if "enabled" in patch:
        after["enabled"] = bool(patch["enabled"])
    if "severity" in patch:
        if patch["severity"] not in ("LOW", "MEDIUM", "HIGH"):
            raise WorkflowError("severity must be LOW, MEDIUM or HIGH")
        after["severity"] = patch["severity"]
    if "acts_role" in patch:
        if patch["acts_role"] not in ACTS_ROLES:
            raise WorkflowError("acts_role must be supervisor or manager")
        after["acts_role"] = patch["acts_role"]
    if "notify" in patch:
        if not isinstance(patch["notify"], list) or any(c not in ("in_app", "sms", "whatsapp", "email") for c in patch["notify"]):
            raise WorkflowError("notify must be a list of in_app, sms, whatsapp, email")
        after["notify"] = patch["notify"]
    if "params" in patch:
        newp = dict(before["params"])
        for k, v in patch["params"].items():
            if k not in default_params:
                raise WorkflowError(f"Unknown parameter {k}")
            _validate_param(k, default_params[k], v)
            newp[k] = v
        after["params"] = newp
    if after == before:
        return before, after
    db.run("UPDATE rules SET enabled=?, severity=?, params=?, notify=?, acts_role=?, version=version+1, updated_at=?, updated_by=? WHERE id=?",
           (int(after["enabled"]), after["severity"], jd(after["params"]), jd(after["notify"]), after["acts_role"], now, user["id"], rule_id))
    return before, after
