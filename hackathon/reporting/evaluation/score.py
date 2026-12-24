"""Scores the chat against questions.json: python3 evaluation/score.py [--times N] [env file ...]. See README.md."""
import argparse
import json
import sys
import uuid
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "compose"))
from check_e2e import Caller, Failed, load, setting  # noqa: E402


def fill(node, tokens):
    if isinstance(node, dict):
        return {key: fill(value, tokens) for key, value in node.items()}
    if isinstance(node, list):
        return [fill(value, tokens) for value in node]
    if isinstance(node, str):
        for name, value in tokens.items():
            node = node.replace("{" + name + "}", value)
    return node


def misses(expect, message):
    """Names of the expected parts the reply does not have. Whatever else the reply has is not judged."""
    spec = (message.get("preview") or {}).get("spec") or {}
    sheets = spec.get("sheets") or []
    found = []
    for name, wanted in expect.items():
        if name == "filters":
            chosen = spec.get("filters") or {}
            found += [f"filters.{key}" for key, values in wanted.items()
                      if sorted((chosen.get(key) or {}).get("values") or [], key=str) != sorted(values, key=str)]
            continue
        if name == "rowFilter":
            ok = any(sheet.get("rowFilter") == wanted for sheet in sheets)
        elif name == "sort":
            ok = any((sheet.get("sort") or [None])[0] == wanted for sheet in sheets)
        elif name == "boundaryCodes":
            ok = sorted(spec.get(name) or []) == sorted(wanted)
        else:
            value = message.get(name) if name in ("type", "refusalReason") else spec.get(name)
            ok = value in (wanted if isinstance(wanted, list) else [wanted])
        if not ok:
            found.append(name)
    return found


def districts(caller):
    level = setting("DISTRICT_TYPE", "DISTRICT")
    areas = caller.boundaries()
    while areas and areas[0]["type"] != level:
        areas = [child for parent in areas for child in caller.boundaries(parent["code"])]
    return areas


def callers():
    profiles = [p.strip() for p in setting("PROFILES", "").split(",") if p.strip()]
    if not profiles:
        sys.exit("E2E_PROFILES is not set")
    level = setting("DISTRICT_TYPE", "DISTRICT")
    common = {"level": level.lower().replace("_", " "), "level_code": level}
    top = Caller(profiles[0])
    areas = districts(top)
    if not areas:
        sys.exit(f"the first profile has no areas of type {level}")
    found = {"top": (top, {**common, "own_area": areas[0]["label"], "own_area_code": areas[0]["code"]})}
    if setting("AREA_USER"):
        area, tokens = Caller("AREA"), dict(common)
        own = {a["code"] for a in area.boundaries()}
        others = [a for a in areas if a["code"] not in own]
        if others and (area.tenant, area.context) == (top.tenant, top.context):
            tokens["other_area"] = others[0]["label"]
        found["area"] = (area, tokens)
    return found


def reply(caller, asks):
    """The last reply of a session of its own, so that no question helps another."""
    place = {"tenantId": caller.tenant}
    session = caller.ok("/chat/sessions/_create", idempotencyKey=f"eval-{uuid.uuid4()}", contextId=caller.context, **place)["session"]["id"]
    for text in asks:
        message = caller.ok("/chat/messages/_create", idempotencyKey=f"eval-{uuid.uuid4()}", sessionId=session, text=text, **place)["message"]
    return message


def ask(item, caller, tokens):
    try:
        asks = fill(item["ask"], tokens)
        message = reply(caller, asks if isinstance(asks, list) else [asks])
        wrong = misses(fill(item["expect"], tokens), message)
        return not wrong, "" if not wrong else f"{', '.join(wrong)} (the reply is a {message['type']})"
    except Exception as e:
        return False, str(e) if isinstance(e, Failed) else type(e).__name__


def main():
    options = argparse.ArgumentParser(description=__doc__)
    options.add_argument("--times", type=int, default=1, help="passes over all questions; the model's replies vary")
    options.add_argument("env", nargs="*", help="settings files, as for compose/check_e2e.py")
    chosen = options.parse_args()
    if chosen.times < 1:
        options.error("--times must be at least 1")
    for path in chosen.env:
        load(path)
    try:
        users = callers()
    except Failed as e:
        sys.exit(str(e))
    questions = json.loads((HERE / "questions.json").read_text())
    runnable = [q for q in questions if q["user"] in users
                and ("{other_area}" not in json.dumps(q) or "other_area" in users[q["user"]][1])]
    for q in questions:
        if q not in runnable:
            print(f"SKIP  {q['id']}: no user or area for it in the settings")
    asked, rates = Counter(q["user"] for q in runnable), {user: [] for user in users}
    for number in range(chosen.times):
        print(f"--- pass {number + 1}")
        right = Counter()
        for q in runnable:
            ok, note = ask(q, *users[q["user"]])
            right[q["user"]] += ok
            print(f"{'RIGHT' if ok else 'WRONG'} {q['user']} {q['id']}{': ' + note if note else ''}", flush=True)
        for user, total in asked.items():
            rates[user].append(100 * right[user] / total)
    print("--- score")
    for user, total in asked.items():
        low, high = min(rates[user]), max(rates[user])
        print(f"{user}: {low:.0f}%" + (f" to {high:.0f}%" if high > low else "") + f" of {total} questions, {chosen.times} pass(es)")


if __name__ == "__main__":
    main()
