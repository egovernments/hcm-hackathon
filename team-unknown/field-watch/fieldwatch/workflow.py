"""Flag workflow: NEW -> IN_REVIEW -> VALIDATED -> ACTION_TAKEN -> CLOSED, or DISMISSED.

Guardrails enforced here (not just in the UI):
- Only the supervisor responsible for a flag's team can act on it or see it.
- Dismissal requires a written reason.
- Every transition is written to the audit trail with who and when.
- Nothing here changes anything about a worker: flags are signals to check.
"""
NEW, IN_REVIEW, VALIDATED, ACTION, CLOSED, DISMISSED = (
    "NEW", "IN_REVIEW", "VALIDATED", "ACTION_TAKEN", "CLOSED", "DISMISSED")

ALLOWED = {
    NEW: {IN_REVIEW, DISMISSED},
    IN_REVIEW: {VALIDATED, DISMISSED},
    VALIDATED: {ACTION, DISMISSED},
    ACTION: {CLOSED},
    CLOSED: set(),
    DISMISSED: set(),
}


class WorkflowError(Exception):
    pass


class AccessDenied(WorkflowError):
    pass


def can_access(store, actor_id, flag):
    return actor_id == flag["supervisor_id"]


def visible_flags(store, actor_id, status=None):
    """A supervisor only ever sees their own teams' flags."""
    return store.flags(supervisor_id=actor_id, status=status)


def transition(store, flag_id, actor_id, to_status, ts, note="", reason=None):
    flag = store.flag(flag_id)
    if not can_access(store, actor_id, flag):
        raise AccessDenied(f"{actor_id} is not responsible for {flag['team_id']}")
    frm = flag["status"]
    if to_status not in ALLOWED.get(frm, set()):
        raise WorkflowError(f"cannot move {frm} -> {to_status}")
    if to_status == DISMISSED and not (reason and reason.strip()):
        raise WorkflowError("dismissal requires a reason")
    store.set_status(flag_id, to_status, closed_ts=ts if to_status in (CLOSED, DISMISSED) else None)
    store.add_audit(flag_id, ts, actor_id, frm, to_status, note, reason)
    return store.flag(flag_id)
