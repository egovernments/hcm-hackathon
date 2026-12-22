"""Commands: the ONLY way to change a plan (LAYER_DESIGN 2.6).

Each command validates, applies the change to plain-dict plan data, and returns an :class:`Event`.
The UI, the AI copilot and the graph's human-review node all call these same functions, so every
change is validated and logged the same way. ``dry_run=True`` validates and returns the event
without changing anything.
"""

from __future__ import annotations

import copy
from typing import Any

from microplanner.domain.models import ActorType, Event, FieldValue, Issue, IssueStatus, ValueChoice

FieldValues = dict[str, dict[str, dict[str, Any]]]  # entity_id -> field -> FieldValue as dict


class CommandError(ValueError):
    """Raised when a command is invalid (unknown entity/field, bad value...)."""


def _get_fv(field_values: FieldValues, entity_id: str, field: str) -> FieldValue:
    try:
        return FieldValue.model_validate(field_values[entity_id][field])
    except KeyError as exc:
        raise CommandError(f"unknown value {entity_id}.{field}") from exc


def set_override(
    field_values: FieldValues,
    entity_id: str,
    field: str,
    value: Any,
    *,
    reason: str,
    actor: ActorType = ActorType.USER,
    actor_id: str = "user",
    dry_run: bool = False,
) -> tuple[FieldValues, Event]:
    if not reason.strip():
        raise CommandError("set_override needs a reason")
    fvs = copy.deepcopy(field_values)
    fvs.setdefault(entity_id, {}).setdefault(field, FieldValue().model_dump(mode="json"))
    fv = _get_fv(fvs, entity_id, field)
    before = fv.effective
    fv.override, fv.chosen = value, ValueChoice.OVERRIDE
    event = Event(
        actor_type=actor,
        actor_id=actor_id,
        command="set_override",
        payload={"entity_id": entity_id, "field": field, "value": value},
        before=before,
        after=value,
        reason=reason,
    )
    if dry_run:
        return field_values, event
    fvs[entity_id][field] = fv.model_dump(mode="json")
    return fvs, event


def choose_value(
    field_values: FieldValues,
    entity_id: str,
    field: str,
    choice: ValueChoice,
    *,
    actor: ActorType = ActorType.USER,
    actor_id: str = "user",
    dry_run: bool = False,
) -> tuple[FieldValues, Event]:
    fvs = copy.deepcopy(field_values)
    fv = _get_fv(fvs, entity_id, field)
    if choice is ValueChoice.OVERRIDE and fv.override is None:
        raise CommandError("no override value to choose; use set_override")
    before = fv.effective
    fv.chosen = choice
    event = Event(
        actor_type=actor,
        actor_id=actor_id,
        command="choose_value",
        payload={"entity_id": entity_id, "field": field, "choice": choice.value},
        before=before,
        after=fv.effective,
    )
    if dry_run:
        return field_values, event
    fvs[entity_id][field] = fv.model_dump(mode="json")
    return fvs, event


def set_assumption(
    assumptions: dict[str, dict[str, Any]],
    key: str,
    value: float | int | str,
    *,
    actor: ActorType = ActorType.USER,
    actor_id: str = "user",
    dry_run: bool = False,
) -> tuple[dict[str, dict[str, Any]], Event]:
    if key not in assumptions:
        raise CommandError(f"unknown assumption {key!r}")
    new = copy.deepcopy(assumptions)
    before = new[key]["value"]
    new[key]["value"], new[key]["source"] = value, "user"
    event = Event(
        actor_type=actor,
        actor_id=actor_id,
        command="set_assumption",
        payload={"key": key, "value": value},
        before=before,
        after=value,
    )
    return (assumptions, event) if dry_run else (new, event)


def decide_issue(
    issue: dict[str, Any],
    decision: IssueStatus,
    *,
    note: str | None = None,
    actor_id: str = "user",
) -> tuple[dict[str, Any], Event]:
    if decision is IssueStatus.OPEN:
        raise CommandError("decision must be accepted, edited or rejected")
    model = Issue.model_validate(issue)
    before = model.status
    model.status, model.decision_note, model.decided_by = decision, note, actor_id
    event = Event(
        actor_type=ActorType.USER,
        actor_id=actor_id,
        command="decide_issue",
        payload={"issue_id": model.issue_id, "decision": decision.value},
        before=before.value,
        after=decision.value,
        reason=note,
    )
    return model.model_dump(mode="json"), event
