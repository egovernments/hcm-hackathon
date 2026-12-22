"""Optional step: Claude words ONE short next-best-action message per facility.

The rule engine still decides everything: which facility is flagged, by which rule,
with which evidence and action (from MDMS). Claude only turns the flags of one
facility into a short message for its supervisor. It may not add facilities, drop
flags, or invent numbers; the reply is checked and the run fails loudly if not.

Switched on with NBA_CLAUDE=on. Sent to the API: facility code, rule id, severity,
evidence text, action text, flagged-yesterday. No names, no raw records.
Only tenants listed in NBA_CLAUDE_TENANTS (default: lt = made-up test data) are sent.
Credential: ANTHROPIC_API_KEY in the environment (never in code or git).
"""
from __future__ import annotations

import json
import os
from collections import defaultdict

from supervisor_nba.engine import ConfigError

MODEL = os.environ.get("NBA_CLAUDE_MODEL", "claude-opus-5-5")
CHUNK = 40  # facilities per request

SYSTEM = (
    "You help health-campaign supervisors decide what to do first tomorrow morning. "
    "For each facility you get the rules that fired today: severity, the evidence "
    "(with the real numbers) and the agreed action. Write one message per facility, "
    "at most two short sentences, plain words a field supervisor reads on a phone. "
    "Lead with the most severe problem and its action. If a flag also fired yesterday, "
    "say it is a repeat. Use only the numbers in the evidence; do not invent causes, "
    "names or numbers, and do not add actions that are not in the input. "
    "Return every facility code you were given, exactly once."
)

SCHEMA = {
    "type": "object",
    "properties": {
        "messages": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "boundary_code": {"type": "string"},
                    "message": {"type": "string"},
                },
                "required": ["boundary_code", "message"],
                "additionalProperties": False,
            },
        }
    },
    "required": ["messages"],
    "additionalProperties": False,
}


def enabled() -> bool:
    return os.environ.get("NBA_CLAUDE", "off").lower() == "on"


def _allowed(tenant_id: str):
    allowed = {t.strip() for t in os.environ.get("NBA_CLAUDE_TENANTS", "lt").split(",") if t.strip()}
    if tenant_id not in allowed:
        raise ConfigError(
            f"NBA_CLAUDE=on but tenant '{tenant_id}' is not in NBA_CLAUDE_TENANTS ({sorted(allowed)}): "
            "sending this tenant's results to the Claude API needs an explicit decision"
        )
    if not os.environ.get("ANTHROPIC_API_KEY"):
        raise ConfigError("NBA_CLAUDE=on but ANTHROPIC_API_KEY is not set in the Airflow environment")


def _ask(client, facilities: dict[str, list[dict]]) -> dict[str, str]:
    payload = [
        {"boundary_code": code, "flags": [
            {k: f[k] for k in ("rule_id", "severity", "evidence", "action", "flagged_previous_day")}
            for f in sorted(flags, key=lambda f: f["severity_rank"])
        ]}
        for code, flags in facilities.items()
    ]
    response = client.beta.messages.create(
        model=MODEL,
        max_tokens=16000,
        system=SYSTEM,
        output_config={"effort": "low", "format": {"type": "json_schema", "schema": SCHEMA}},
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",
        messages=[{"role": "user", "content": json.dumps(payload)}],
    )
    if response.stop_reason != "end_turn":
        raise RuntimeError(f"Claude stopped with '{response.stop_reason}' (expected end_turn)")
    text = next(b.text for b in response.content if b.type == "text")
    out = {m["boundary_code"]: m["message"].strip() for m in json.loads(text)["messages"]}
    if set(out) != set(facilities):
        raise RuntimeError(
            f"Claude reply facilities do not match: missing {sorted(set(facilities) - set(out))}, "
            f"extra {sorted(set(out) - set(facilities))}"
        )
    return out


def word_recommendations(run: dict, recos: list[dict], yesterday: set) -> list[dict]:
    """Adds ai_message / ai_model to every recommendation row. Rows are not added or removed."""
    if not recos:
        return recos
    _allowed(run["tenant_id"])
    import anthropic

    client = anthropic.Anthropic(timeout=120.0, max_retries=2)
    by_facility: dict[str, list[dict]] = defaultdict(list)
    for r in recos:
        by_facility[r["boundary_code"]].append(
            {**r, "flagged_previous_day": (r["boundary_code"], r["rule_id"]) in yesterday})
    codes = sorted(by_facility)
    messages: dict[str, str] = {}
    for i in range(0, len(codes), CHUNK):
        messages.update(_ask(client, {c: by_facility[c] for c in codes[i:i + CHUNK]}))
    return [{**r, "ai_message": messages[r["boundary_code"]], "ai_model": MODEL} for r in recos]
