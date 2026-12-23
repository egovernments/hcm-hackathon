"""Tomorrow's plan from today's result and the decisions, and the check before it goes out."""
import math

BUFFER = 0.05          # within 5% of target counts as achieved (assumed)
MISTAKE_FACTOR = 1.5   # above this share of capacity a target is treated as a mistake (assumed)
UNUSUAL = 0.30         # a change of more than 30% from the suggested figure is flagged (assumed)


def _chosen(recs, decisions):
    for r in recs:
        d = decisions.get(r["key"])
        if d is not None and 0 <= d["action"] < len(r["actions"]):
            yield r, r["actions"][d["action"]]


def build(facts, recs, decisions, changes=None, with_changes=True, spread=None, owed=None):
    """Per team: target, the parts it is made of, capacity, instructions, and `next`: what the team does tomorrow.

    Every team has a `next` list, also one with no risk: first its target and why, then what it was told by the
    decisions taken, in the order the recommendations are ranked.
    `spread` is given once the campaign has been extended: for each team the children still to reach and the days
    left. The target then starts from that share and not from the day's plan with today's gap on top.
    `owed` is for each team what it still owes from the days before today and the days left. An equal share of it
    is added to tomorrow, as far as the team's capacity allows; what cannot fit in the days left is `short`.
    """
    changes = changes if (changes and with_changes) else dict(adjust={}, moves=[])
    names = {t["id"]: t["name"] for t in facts["teams"]}
    out = []
    for t in facts["teams"]:
        parts, v, cap, tell = [], t["planned"], t["capacity"], []
        gap = t["planned"] - t["done"]
        why = "as planned"
        sp = (spread or {}).get(t["id"])
        if sp:
            v = sp["target"]
            over = f"{sp['days']} day{'' if sp['days'] == 1 else 's'}"
            parts.append(f"{sp['pending']} left over {over}")
            why = f"{sp['pending']} children still to reach, spread over the {over} left after the extension"
            if t["sync"] == "none":
                parts.append("no data today")
        elif t["sync"] == "none":
            parts.append("no data, kept as planned")
            why = "today's data has not arrived, so the plan is unchanged"
        elif gap > BUFFER * t["planned"]:
            v += gap
            parts.append(f"+{gap} carried")
            why = f"{t['planned']} planned and {gap} not reached today"
        elif gap < 0:
            v += gap
            parts.append(f"-{-gap} ahead")
            why = f"{t['planned']} planned, {-gap} already done ahead of plan"
        ow, debt = (owed or {}).get(t["id"]), None
        if ow and ow["arrears"] > 0 and ow["days"] > 0 and not sp and t["sync"] != "none":
            take = min(math.ceil(ow["arrears"] / ow["days"]), max(0, cap - v))
            later = (ow["days"] - 1) * max(0, cap - t["planned"])  # room on the days after tomorrow
            debt = dict(arrears=ow["arrears"], days=ow["days"], taken=take, short=max(0, ow["arrears"] - take - later))
            v += take
            if take:
                why += f", plus {take} of the {ow['arrears']} still owed from earlier days"
                if ow.get("missing"):
                    days = " and ".join(f"Day {d}" for d in ow["missing"])
                    why += f" ({days} counted as not reached: its data never arrived)"
            if gap >= 0:
                # The column starts from today's target (the day's plan with the arrears on top) less what was done,
                # then says how much of that goes into tomorrow and how much stays for the later days.
                carried = gap if gap > BUFFER * t["planned"] else 0
                missed, into = t["planned"] + ow["arrears"] - t["done"], carried + take
                parts[:] = [p for p in parts if not p.endswith(" carried")]
                parts += [f"{missed} not reached", f"+{into} tomorrow"] + ([f"{missed - into} later"] if missed > into else [])
                debt.update(missed=missed, tomorrow=into)
            elif take:
                parts.append(f"+{take} arrears")
        then = []  # what changes the target after that, in words a team lead can read
        for r, a in _chosen(recs, decisions):
            fx = (a.get("fx") or {}).get(t["id"])
            if fx:
                v += fx
                parts.append(f"{'+' if fx > 0 else '-'}{abs(fx)} {r['place']}")
                then.append(f"{'take on' if fx > 0 else 'hand over'} {abs(fx)} ({r['name'].lower()}, {r['place']})")
            cap += (a.get("cap") or {}).get(t["id"], 0)
            if a.get("tell_team") and a.get("team") == t["id"]:
                tell.append(a["tell_team"])
        for m in changes["moves"]:
            if m["to"] == t["id"]:
                v += m["n"]
                parts.append(f"+{m['n']} from {names[m['from']]}")
                then.append(f"take on {m['n']} from {names[m['from']]}")
            if m["from"] == t["id"]:
                v -= m["n"]
                parts.append(f"-{m['n']} to {names[m['to']]}")
                then.append(f"hand over {m['n']} to {names[m['to']]}")
        adj = changes["adjust"].get(t["id"], 0)
        if adj:
            v += adj
            parts.append(f"{'+' if adj > 0 else '-'}{abs(adj)} by you")
            then.append(f"{abs(adj)} {'more' if adj > 0 else 'fewer'} set by your supervisor")
        target = max(0, v)
        first = f"Reach {target} children: {why}" + (f". Then {', '.join(then)}." if then else ".")
        sync_first = ["Sync your devices before starting."] if t["sync"] == "none" else []
        out.append(dict(id=t["id"], name=t["name"], planned=t["planned"], done=t["done"], sync=t["sync"],
                        raw=v, target=target, parts=parts, capacity=cap, tell=tell, owed=debt, next=[first, *sync_first, *tell]))
    return out


def _room(t, days):
    """What a team can still take on in the days left, after its own plan and its own arrears."""
    o = t.get("owed") or dict(arrears=0, taken=0)
    return max(0, max(0, t["capacity"] - t["target"]) + (days - 1) * max(0, t["capacity"] - t["planned"]) - (o["arrears"] - o["taken"]))


def check(facts, recs, decisions, changes, spread=None, owed=None):
    """Problems block confirmation. Warnings do not. Tips offer a better split."""
    teams = build(facts, recs, decisions, changes, spread=spread, owed=owed)
    suggested = {t["id"]: t["target"] for t in build(facts, recs, decisions, changes, with_changes=False, spread=spread, owed=owed)}
    moves = (changes or {}).get("moves", [])
    items = []
    for t in teams:
        s, c, tid = suggested[t["id"]], t["capacity"], t["id"]
        if t["raw"] < 0:
            fix = dict(kind="remove_moves_from", team=tid) if any(m["from"] == tid for m in moves) else dict(kind="reset_team", team=tid)
            items.append(dict(level="problem", team=tid, fix=fix,
                              text=f"{t['name']} would go below zero: {-t['raw']} more children were taken from it than it has."))
        elif t["target"] > c * MISTAKE_FACTOR:
            fix = dict(kind="remove_moves_to", team=tid) if any(m["to"] == tid for m in moves) else dict(kind="reset_team", team=tid)
            items.append(dict(level="problem", team=tid, fix=fix,
                              text=f"{t['name']} gets {t['target']}. That is more than one and a half times what a team can do in a day (about {c}). This looks like a mistake."))
        else:
            if t["target"] > c:
                items.append(dict(level="warning", team=tid, text=f"{t['name']} gets {t['target']}, which is {t['target'] - c} above the most a team can do in a day (about {c})."))
            if s > 0 and abs(t["target"] - s) > s * UNUSUAL:
                items.append(dict(level="warning", team=tid, unusual=True, fix=dict(kind="undo_team", team=tid),
                                  text=f"{t['name']} is {abs(t['target'] - s)} {'above' if t['target'] > s else 'below'} the suggested {s}. Check this is what you meant."))
            if t["sync"] == "none" and t["target"] > s:
                items.append(dict(level="warning", team=tid, text=f"{t['name']} has sent no data today and you gave it more work."))
    total, sug, most = sum(t["target"] for t in teams), sum(suggested.values()), sum(t["capacity"] for t in teams)
    if total > most and total > sug:
        items.append(dict(level="problem", fix=dict(kind="reset_all"),
                          text=f"The plan ({total}) is more than all teams together can do in a day ({most})."))
    elif total > most:
        items.append(dict(level="warning", text=f"The work carried over ({total}) is more than all teams together can do in a day ({most}). "
                                                  "Moving work between teams will not fix this; it needs more people or more days."))
    if total < sug:
        items.append(dict(level="warning", fix=dict(kind="reset_all"), text=f"Your changes leave {sug - total} children out of tomorrow's plan. No team has them."))
    if total > sug:
        items.append(dict(level="warning", text=f"Your changes add {total - sug} children more than the suggested plan."))
    short = [t for t in teams if t.get("owed") and t["owed"]["short"] > 0]
    if short:
        # A team that cannot clear its own arrears is not yet a reason for more days: the other teams may have room.
        n, d = sum(t["owed"]["short"] for t in short), short[0]["owed"]["days"]
        room = sum(_room(t, d) for t in teams if t["sync"] != "none" and not (t.get("owed") and t["owed"]["short"] > 0))
        who, left = " and ".join(t["name"] for t in short), f"the {d} day{'' if d == 1 else 's'} left"
        if n <= room:
            items.append(dict(level="warning", needs_moves=True,
                              text=f"{who} cannot clear {n} children owed from earlier days on their own in {left}. "
                                   f"The other teams have room for {room} over those days: move work to them."))
        else:
            items.append(dict(level="warning", needs_days=True,
                              text=f"{n - room} children owed from earlier days do not fit in {left}, even with every team at the most "
                                   f"it can do and work moved between teams ({who}). This needs more days: extend the campaign."))
    open_critical = sum(1 for r in recs if r["severity"] == "critical" and r["key"] not in decisions)
    if open_critical:
        items.append(dict(level="warning", text=f"{open_critical} critical risk has no decision yet. The plan can be confirmed, but it is marked incomplete."))
    # Tips: a better split. Room already offered to one team is not offered again.
    room = {u["id"]: u["capacity"] - u["target"] for u in teams if u["sync"] != "none" and u["capacity"] > u["target"]}
    names = {u["id"]: u["name"] for u in teams}
    for t in sorted(teams, key=lambda x: x["capacity"] - x["target"]):
        over = t["target"] - t["capacity"]
        if 0 < over and t["target"] <= t["capacity"] * MISTAKE_FACTOR and any(room.values()):
            uid = max(room, key=room.get)
            n = min(over, room[uid])
            items.append(dict(level="tip", fix=dict(kind="move", **{"from": t["id"], "to": uid, "n": n}),
                              text=f"Move {n} children from {t['name']} to {names[uid]}, which has room for {room[uid]}."))
            room[uid] -= n
    return dict(items=items, total=total, suggested=sug, most_possible=most,
                problems=sum(i["level"] == "problem" for i in items), warnings=sum(i["level"] == "warning" for i in items))
