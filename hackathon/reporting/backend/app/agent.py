"""Chat: Claude asks, refuses or proposes a report spec. It never sees rows and never writes SQL."""

import json
import logging

import anthropic
from pydantic import ValidationError

from . import config, lists, report, stock
from .catalog import AREA_LEVELS, COLUMNS, DATASETS, REPORT_MAP, STOCK_FACILITY_COLUMNS, STOCK_USER_COLUMNS
from .spec import MEASURE_KEYS, ReportSpec

MAX_TOOL_ROUNDS = 5
MAX_TURNS = 20  # then the conversation starts afresh, so it cannot grow without limit
log = logging.getLogger("uvicorn.error")

SYSTEM = """You help field and programme staff get reports from an SMC (seasonal malaria chemoprevention) campaign.
Many are not technical: use short, plain English.

For every user message, end with exactly one of these tools:
- ask_user: when the request leaves out something that changes the result. Ask one question with 2 to 4 options.
- propose_report: when you know what to show. The user sees a preview and must press Generate, so do not ask them to confirm in words.
- refuse: when the data cannot answer it.

These datasets are available:
- distribution: totals and coverage by area and cycle.
{sources}
- stock_facility: SPAQ stock in hand, one row per health facility.
- stock_user: SPAQ stock in hand, one row per user.
The two balances are for the whole campaign to date: never ask them for a period, and refuse a balance by cycle or date. stock_transactions can be for all dates, the last N days or a date range, never a cycle: ask for the period if the user gave none ("all transactions" means all dates), and quote it in "basis" (period). If the user asks for stock without saying by health facility or by user, ask which. For stock, "basis" quotes the words that ask for stock (report_type) and that choose health facility or user (area); "period" may be empty.
You never see the rows of a report; the server shows them to the user.
Registration, household, user sync and anomaly reports are not available yet; say so with refuse. Also refuse questions about causes, opinions or anything else not in the columns. Never invent a column, figure or area name.

Propose a report only when exactly one report matches what the user said. Never fill a gap with your own assumption. Three things must come from the user:
1. Report type: totals and coverage, or a list of individual children. Words like "report", "data", "performance", "status" or "progress" do not decide this.
2. Area: the level to group by (LGA, ward, health facility, community), a named place, or clearly the whole campaign.
3. Period: a cycle, the latest cycle, all cycles, a comparison of cycles, or dates.
If any is missing, or a word could mean two things (a name that exists at two levels, "not covered", "top" without saying by what), ask_user. Ask one question at a time, the most important first, and do not ask again what the user already answered.
In propose_report, "basis" must quote, word for word, the part of the user's messages that settles each of the three. If you cannot quote it, you have to ask.
The campaign facts give the latest cycle number: when the user says latest, use that number and never ask for it.
To compare or show all cycles include the "cycle" column; for the latest or one cycle set "cycles". Coverage is per cycle and must not be added across cycles.

{defaults}

Columns to propose for distribution: the area level asked for, its immediate parent area (so same-named places can be told apart), target, reached and coverage_pct. Add other columns, filters or sorting only when the user asks.

Columns to propose for stock balances: the area columns (country, state, lga, ward, health_facility; plus username and name_of_user for stock_user) and for both spaq1 and spaq2: received, administered (stock_user) or issued (stock_facility), returned, in_transit and in_hand.

Users may use other words: "province" is state, "district" is usually lga, "settlement" is community. When the user asks to add a column the current dataset has, propose the current report again with it added. If a column is not listed for that dataset, refuse in one or two sentences, say it is not available in this report (never claim the data does not record it: you only know this column list), name the closest columns that are available, and do not suggest switching to a different report unless it would answer the need.

The order of "columns" is the order shown. When refining, keep the current order, add new columns at the end, and reorder when the user asks ("put child name first").

If the user names a country, state or other place that is not in this campaign, refuse in one or two sentences: say there is no data for it and name what the campaign does cover.

When the user names a place, call find_areas to get the exact spelling before filtering on it.

When refining, start from the current spec and change only what the user asked for.

distribution columns:
{columns}

stock_facility columns:
{facility}

stock_user columns:
{user}

{lists}
""".format(
    sources="\n".join(f"- {name}: {source['use_when']}" for name, source in REPORT_MAP.items()),
    defaults="\n".join(
        f"Columns to propose for {name}: {', '.join(k for k, c in source['columns'].items() if c.get('default'))},"
        " plus any the user asks for."
        for name, source in REPORT_MAP.items()
    ),
    columns="\n".join(f"- {c.key}: {c.label}. {c.description}" for c in COLUMNS),
    facility=", ".join(c.key for c in STOCK_FACILITY_COLUMNS),
    user=", ".join(c.key for c in STOCK_USER_COLUMNS),
    lists="\n\n".join(
        f"{name} columns:\n" + "\n".join(f"- {c.key}: {c.label}. {c.description}" for c in DATASETS[name][1])
        for name in REPORT_MAP
    ),
)


def _obj(properties: dict) -> dict:
    return {"type": "object", "properties": properties, "required": list(properties), "additionalProperties": False}


_ALL_KEYS = list(dict.fromkeys(c.key for _, columns in DATASETS.values() for c in columns))
_STRINGS = {"type": "array", "items": {"type": "string"}}
_LEVEL = {"type": "string", "enum": list(AREA_LEVELS)}
_NULL_DATE = {"anyOf": [{"type": "string", "format": "date"}, {"type": "null"}]}

TOOLS = [
    {
        "name": "ask_user",
        "description": "Ask the user one clarifying question.",
        "strict": True,
        "input_schema": _obj({"question": {"type": "string"}, "options": _STRINGS}),
    },
    {
        "name": "refuse",
        "description": "Say plainly why this cannot be answered, and what can be asked instead.",
        "strict": True,
        "input_schema": _obj({"reason": {"type": "string"}}),
    },
    {
        "name": "find_areas",
        "description": "Look up exact area names at one level. Use an empty search to list the first names.",
        "strict": True,
        "input_schema": _obj({"level": _LEVEL, "search": {"type": "string"}}),
    },
    {
        "name": "propose_report",
        "description": "Propose the report, only once type, area and period are settled by the user. Use empty arrays or null for anything not requested.",
        "strict": True,
        "input_schema": _obj(
            {
                "basis": _obj(
                    {"report_type": {"type": "string"}, "area": {"type": "string"}, "period": {"type": "string"}}
                ),
                "dataset": {
                    "type": "string",
                    "enum": ["distribution", "child_list", "stock_facility", "stock_user", "stock_transactions"],
                },
                "title": {"type": "string"},
                "columns": {"type": "array", "items": {"type": "string", "enum": _ALL_KEYS}},
                "cycles": {"type": "array", "items": {"type": "integer"}},
                "area_filters": {"type": "array", "items": _obj({"level": _LEVEL, "names": _STRINGS})},
                "measure_filters": {
                    "type": "array",
                    "items": _obj(
                        {
                            "key": {"type": "string", "enum": sorted(MEASURE_KEYS)},
                            "op": {"type": "string", "enum": ["<", "<=", ">", ">=", "="]},
                            "value": {"type": "number"},
                        }
                    ),
                },
                "last_days": {"anyOf": [{"type": "integer"}, {"type": "null"}]},
                "date_from": _NULL_DATE,
                "date_to": _NULL_DATE,
                "sort": {
                    "type": "array",
                    "items": _obj(
                        {
                            "key": {"type": "string", "enum": _ALL_KEYS},
                            "dir": {"type": "string", "enum": ["asc", "desc"]},
                        }
                    ),
                },
            }
        ),
    },
]


class AgentError(RuntimeError):
    pass


def make_client() -> anthropic.Anthropic:
    if not config.env("ANTHROPIC_API_KEY"):
        raise AgentError("The Claude API key is not configured yet. You can still use 'Start without chat'.")
    return anthropic.Anthropic(timeout=60.0)


def _call(client, messages):
    try:
        return client.beta.messages.create(
            model=config.MODEL,
            max_tokens=16000,
            system=SYSTEM,
            tools=TOOLS,
            messages=messages,
            thinking={"type": "adaptive"},
            output_config={"effort": "low"},  # short chat turns: favour speed
            cache_control={"type": "ephemeral"},
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
        )
    except anthropic.AuthenticationError as exc:
        raise AgentError("The Claude API key was rejected.") from exc
    except anthropic.RateLimitError as exc:
        raise AgentError("The assistant is busy. Please try again in a moment.") from exc
    except anthropic.APIStatusError as exc:
        log.warning("Claude API error: HTTP %s", exc.status_code)
        raise AgentError(f"The assistant could not answer (HTTP {exc.status_code}).") from exc
    except anthropic.APIConnectionError as exc:
        raise AgentError("Could not reach the Claude API.") from exc


FACTS = "Campaign facts (from the server):"
VAGUE = {"", "report", "a report", "the report", "data", "performance", "status", "progress", "coverage report"}


def _plain(text: str) -> str:
    return " ".join(text.lower().split())


def _user_words(messages: list) -> str:
    """Everything the user typed or clicked in this conversation."""
    return " | ".join(
        _plain(block["text"])
        for m in messages
        if m["role"] == "user" and isinstance(m["content"], list)
        for block in m["content"]
        if isinstance(block, dict)
        and block.get("type") == "text"
        and not block["text"].startswith(("Current report spec", FACTS))
    )


def _slots(spec: dict) -> dict:
    columns = spec.get("columns", [])
    source = REPORT_MAP.get(spec.get("dataset"))
    if source:
        slots = {"report_type": spec["dataset"]}
        filters = spec.get("area_filters") or []
        if "area" in source["requires"]:
            slots["area"] = (sorted(c for c in columns if c in AREA_LEVELS), filters)
        elif filters:
            slots["area"] = filters
        dates = (spec.get("last_days"), str(spec.get("date_from") or ""), str(spec.get("date_to") or ""))
        slots["period"] = (spec.get("cycles") or [], *dates)
        return slots
    if spec.get("dataset", "").startswith("stock_"):  # the area is the choice of holder; there is no period
        return {"report_type": "stock", "area": (spec["dataset"], spec.get("area_filters") or [])}
    return {
        "report_type": spec.get("dataset", "distribution"),
        "area": (sorted(c for c in columns if c in AREA_LEVELS), spec.get("area_filters") or []),
        "period": (
            spec.get("cycles") or [],
            "cycle" in columns,
            spec.get("last_days"),
            str(spec.get("date_from") or ""),
            str(spec.get("date_to") or ""),
        ),
    }


def check_basis(basis: dict, spec: ReportSpec, messages: list, current_spec: dict | None) -> None:
    """Reject a proposal unless the user settled type, area and period, or left them as on screen."""
    said = _user_words(messages)
    proposed = _slots(spec.model_dump(mode="json"))
    on_screen = _slots(current_spec) if current_spec else {}
    missing = []
    for slot, value in proposed.items():
        quote = _plain(basis.get(slot, ""))
        quoted = quote in said and (quote not in VAGUE)
        if not quoted and on_screen.get(slot) != value:
            missing.append(slot.replace("_", " "))
    if missing:
        raise ValueError(f"The user has not settled: {', '.join(missing)}. Use ask_user; do not assume.")


def _result(tool_use_id: str, content: str, error: bool = False) -> dict:
    return {"type": "tool_result", "tool_use_id": tool_use_id, "content": content, "is_error": error}


def chat(session: dict, message: str, current_spec: dict | None, client=None) -> dict:
    """One user turn. The session is only updated if the turn succeeds."""
    client = client or make_client()
    if session.get("turns", 0) >= MAX_TURNS:
        session.update(messages=[], pending=[], turns=0)  # the report on screen carries the context over
    content = list(session.get("pending", []))  # answers to the previous turn's final tool calls
    if not session.get("messages"):
        info = report.campaign_info()
        content.append(
            {
                "type": "text",
                "text": f"{FACTS} latest cycle {info['latest_cycle']}, deliveries from {info['first_date']} to {info['last_date']}. This campaign covers only these countries: {', '.join(report.find_areas('country'))}; states: {', '.join(report.find_areas('state'))}.",
            }
        )
    if current_spec:
        content.append({"type": "text", "text": "Current report spec on screen: " + json.dumps(current_spec)})
    content.append({"type": "text", "text": message})
    messages = list(session.get("messages", [])) + [{"role": "user", "content": content}]

    for _ in range(MAX_TOOL_ROUNDS):
        response = _call(client, messages)
        if response.stop_reason in ("refusal", "max_tokens", "schema_enforcement_failed"):
            raise AgentError("The assistant could not complete that. Please reword and try again.")
        messages.append({"role": "assistant", "content": response.content})
        calls = [b for b in response.content if b.type == "tool_use"]
        if not calls:
            text = " ".join(b.text for b in response.content if b.type == "text").strip()
            session.update(messages=messages, pending=[], turns=session.get("turns", 0) + 1)
            return {"type": "question", "question": text or "Could you say that another way?", "options": []}

        results, outcome = [], None
        for call in calls:
            args = call.input
            try:
                if call.name == "find_areas":
                    names = report.find_areas(args["level"], args["search"])
                    results.append(_result(call.id, json.dumps(names)))
                    continue
                if outcome:
                    results.append(_result(call.id, "Ignored: only one answer per turn.", True))
                    continue
                if call.name == "ask_user":
                    outcome = {"type": "question", "question": args["question"], "options": args["options"][:4]}
                elif call.name == "refuse":
                    log.info("UNMET REQUEST (text not logged: it can hold personal data)")
                    outcome = {"type": "refusal", "reason": args["reason"]}
                elif call.name == "propose_report":
                    fields = dict(args)
                    basis = fields.pop("basis", {})
                    spec = ReportSpec.model_validate(fields)
                    check_basis(basis, spec, messages, current_spec)
                    outcome = preview(spec)
                else:
                    raise ValueError(f"Unknown tool {call.name}")
                results.append(_result(call.id, "Shown to the user."))
            except (ValidationError, ValueError, KeyError) as exc:  # send it back so Claude can fix it
                results.append(_result(call.id, str(exc)[:500], True))

        if outcome:
            session.update(messages=messages, pending=results, turns=session.get("turns", 0) + 1)
            return outcome
        messages.append({"role": "user", "content": results})
    raise AgentError("I could not work that out. Please say which area level and cycle you need.")


def engine(spec: ReportSpec):
    """The map's list reports share one engine; calculations have their own."""
    if spec.dataset in REPORT_MAP:
        return lists.ListReport(spec.dataset)
    return stock if spec.dataset.startswith("stock_") else report


def preview(spec: ReportSpec) -> dict:
    """What the user checks before generating: columns, filters, made-up rows and the size."""
    source = engine(spec)
    spec, notes = source.resolve(spec)
    rows = source.estimate_rows(spec)
    return {
        "type": "preview",
        "spec": spec.model_dump(mode="json"),
        "logic": source.explain(spec) + notes,
        "sample_rows": source.sample_rows(spec.columns),
        "estimated_rows": rows,
        "too_large": spec.dataset in REPORT_MAP and source.too_large(rows),
    }
