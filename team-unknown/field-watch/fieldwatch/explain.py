"""Plain-language wording for flags.

`template()` is deterministic and always available: it is the fallback so a flag can
never be blocked by an AI outage. `explain_with_claude()` optionally rewrites the
same facts more readably. Guardrails (both paths): wording is a signal to check, never
an accusation; only pseudonymised facts (worker id, numbers) are sent to the model.
"""
import os

SIGNAL = "Worth checking:"


def template(f: dict) -> str:
    e, m = f["evidence"], f["metric"]
    c = f["check"]
    w = f["worker_id"]
    if c == "location_outside_area":
        return (f"{SIGNAL} {e['count']} deliveries by {w} were up to {m:.0f} m outside the assigned "
                f"area (limit {f['threshold']:.0f} m). Could be cross-cover or GPS drift.")
    if c == "delivery_time_window":
        return (f"{SIGNAL} {e['count']} deliveries by {w} were recorded up to {m:.0f} min outside "
                f"working hours ({e['window']}). Could be a late finish or a wrong phone clock.")
    if c == "delivery_rate":
        return (f"{SIGNAL} {w} recorded {e['peak']} deliveries within {e['window_minutes']} minutes "
                f"(limit {f['threshold']:.0f}). Could be a dense compound or batch entry.")
    if c == "load_mismatch":
        return (f"{SIGNAL} {w} was issued {e['issued']} packs, recorded {e['delivered']} deliveries "
                f"and returned {e['returned']}: {abs(e['unaccounted'])} packs "
                f"({m:.0f}%) are unaccounted for. Could be a counting or return-slip gap.")
    if c == "device_not_synced":
        return (f"{SIGNAL} {w}'s phone had not synced for {m:.0f} min while recording activity "
                f"(limit {f['threshold']:.0f} min). Could be poor signal.")
    if c == "skipped_households":
        return (f"{SIGNAL} {e['uncovered']} of {e['assigned']} households assigned to {w} "
                f"({m:.0f}%) have no recorded visit. Could be refusals or inaccessible homes.")
    if c == "duplicate_beneficiary":
        ids = ", ".join(r["worker_id"] for r in e["records"])
        return (f"{SIGNAL} the same child in household {f['subject_id']} was recorded "
                f"{len(e['records'])} times (by {ids}). Could be a re-registration.")
    return f"{SIGNAL} {f['check']} ({m})."


def explain_with_claude(f: dict, history=None, model=None) -> str:
    """Optional. Falls back to template() on any problem (no SDK, no key, API error)."""
    try:
        import anthropic  # not required for the rest of the system
        client = anthropic.Anthropic()
        prompt = (
            "Rewrite this field-activity flag for a health campaign supervisor in 2 plain "
            "sentences. It is a signal to check, never an accusation. Mention one innocent "
            "possible reason. Use only these facts; do not invent any.\n\n"
            f"Facts: {template(f)}\nRecent history (pseudonymised): {history or 'none'}")
        r = client.messages.create(model=model or os.environ.get("FIELDWATCH_MODEL", "claude-sonnet-5-5"),
                                   max_tokens=200, messages=[{"role": "user", "content": prompt}])
        text = r.content[0].text.strip()
        return text if text else template(f)
    except Exception:
        return template(f)
