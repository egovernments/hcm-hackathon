"""Requests -> household tasks -> visits -> assignments, and the figures reported from them."""
import time
from collections import Counter, defaultdict
from datetime import date, timedelta
from itertools import combinations

from . import grid
from .domain import (ASSIGNED, DELIVERED_STATUSES, DONE, OPEN, REASON_ORDER, REASONS, UNASSIGNED, Request, State,
                     Task, Visit)
from .eligibility import first_match


def log(state: State, kind: str, **data) -> None:
    state.events.append({"at": time.time(), "kind": kind, **data})


# ---------------------------------------------------------------- requests

def post_request(state: State, programme_id: str, cells: set, start_date: str, days: int, created_by: str,
                 note: str = "") -> Request:
    req = Request(id=state.next_id("REQ"), programme_id=programme_id, cells=set(cells), start_date=start_date,
                  days=days, created_by=created_by, created_at=time.time(), note=note)
    state.requests[req.id] = req
    log(state, "request_posted", request_id=req.id, programme_id=programme_id)
    return req


# ---------------------------------------------------------------- expand

def _wanted(programme, household) -> list:
    """Deliveries this household is eligible for under the programme's own rules."""
    out = []
    if programme.beneficiary_type == "HOUSEHOLD":
        match = first_match(programme.rules, {"memberCount": household.member_count})
        if match:
            out.append((None, *match))
    else:
        for member in household.members:
            match = first_match(programme.rules, {"age": member.age_months})
            if match:
                out.append((member.id, *match))
    return out


def expand(state: State, req: Request) -> None:
    """Create one task per eligible household or member in the requested area. Existing tasks are kept.

    A household or member already covered by another request of the same programme gets no second task.
    """
    programme = state.programmes[req.programme_id]
    existing = {(t.household_id, t.member_id) for t in state.tasks.values() if t.programme_id == req.programme_id}
    covered = programme.cells
    for household in state.households.values():
        if not household.planned or household.cell not in req.cells:
            continue
        for member_id, rule, amount in _wanted(programme, household):
            if (household.id, member_id) in existing:
                continue
            task = Task(
                id=state.next_id("TSK"), request_id=req.id, programme_id=programme.id,
                intervention=programme.intervention, household_id=household.id, member_id=member_id,
                product=rule["product"], product_variant_id=rule.get("productVariantId"),
                quantity=amount, needs_cold_chain=programme.needs_cold_chain,
                carry_units=programme.carry_units * amount,
            )
            if household.cell not in covered:
                task.state, task.reason = UNASSIGNED, "OUTSIDE_AREA"
            state.tasks[task.id] = task


# ---------------------------------------------------------------- assign

class _Ledger:
    """Stock left at each pick-up point and load carried by each worker on each day."""

    def __init__(self, state: State):
        self.stock = {f.id: dict(f.stock) for f in state.facilities.values()}
        self.visits = Counter()
        self.carry = defaultdict(float)

    def take(self, pickups, worker_id, day, carry):
        for p in pickups:
            self.stock[p["facility_id"]][p["product"]] -= p["quantity"]
        self.visits[(worker_id, day)] += 1
        self.carry[(worker_id, day)] += carry


def _check(state, ledger, worker, tasks, household, day):
    """Return (pickups, None) when the worker can do all tasks in one visit, else (None, reason)."""
    if any(t.intervention not in worker.interventions for t in tasks):
        return None, "NO_QUALIFIED_WORKER"
    if any(t.needs_cold_chain for t in tasks) and not worker.cold_chain:
        return None, "NO_COLD_CHAIN"
    need = Counter()
    for t in tasks:
        need[t.product] += t.quantity
    pickups, here = [], (household.lat, household.lon)
    for product, quantity in need.items():
        stocked = [f for f in state.facilities.values() if ledger.stock[f.id].get(product, 0) >= quantity]
        if not stocked:
            return None, "STOCK_SHORT"
        reachable = [f for f in stocked if grid.km((f.lat, f.lon), here) <= worker.range_km]
        if not reachable:
            return None, "OUT_OF_RANGE"
        nearest = min(reachable, key=lambda f: grid.km((f.lat, f.lon), here))
        pickups.append({"facility_id": nearest.id, "product": product, "quantity": quantity})
    carry = sum(t.carry_units for t in tasks)
    if (ledger.visits[(worker.id, day)] + 1 > worker.max_visits_per_day
            or ledger.carry[(worker.id, day)] + carry > worker.carry_capacity):
        return None, "NO_CAPACITY"
    return pickups, None


def _place(state, ledger, tasks, household, days, split):
    """Give the tasks to the least-loaded capable worker on the earliest possible day."""
    furthest = REASON_ORDER.index("NO_CAPACITY") if not days else 0     # no day in the window is open to these tasks
    for day in days:
        for worker in sorted(state.workers.values(), key=lambda w: (ledger.visits[(w.id, day)], w.id)):
            pickups, reason = _check(state, ledger, worker, tasks, household, day)
            if reason:
                furthest = max(furthest, REASON_ORDER.index(reason))
                continue
            ledger.take(pickups, worker.id, day, sum(t.carry_units for t in tasks))
            visit = Visit(id=state.next_id("VST"), household_id=household.id, date=day, worker_id=worker.id,
                          task_ids=[t.id for t in tasks], pickups=pickups, split=split)
            state.visits[visit.id] = visit
            for t in tasks:
                t.state, t.reason, t.visit_id, t.worker_id, t.date = ASSIGNED, None, visit.id, worker.id, day
            return None
    return REASON_ORDER[furthest]


def _order_routes(state: State) -> None:
    """Order each worker's day by nearest neighbour, starting from the first pick-up point."""
    by_day = defaultdict(list)
    for v in state.visits.values():
        by_day[(v.worker_id, v.date)].append(v)
    for visits in by_day.values():
        first = next((v for v in visits if v.pickups), None)
        if first:
            f = state.facilities[first.pickups[0]["facility_id"]]
            here = (f.lat, f.lon)
        else:
            here = (state.households[visits[0].household_id].lat, state.households[visits[0].household_id].lon)
        left, n = list(visits), 0
        while left:
            nxt = min(left, key=lambda v: grid.km(here, (state.households[v.household_id].lat,
                                                         state.households[v.household_id].lon)))
            n += 1
            nxt.order = n
            here = (state.households[nxt.household_id].lat, state.households[nxt.household_id].lon)
            left.remove(nxt)


def _days(start_date: str, days: int) -> list:
    return [(date.fromisoformat(start_date) + timedelta(days=i)).isoformat() for i in range(days)]


def plan(state: State, start_date: str = None, days: int = None) -> dict:
    """Expand every open request, then assign all tasks that are not yet done. Safe to run again.

    Each request is planned inside its own date window. A start date and number of days, when given,
    narrow planning to those days.
    """
    started = time.time()
    request_days = {}
    for r in state.requests.values():
        if r.status == "OPEN":
            try:
                request_days[r.id] = set(_days(r.start_date, r.days))
            except (ValueError, OverflowError):
                request_days[r.id] = set()         # one bad window must not stop planning for everyone
    window = sorted(set().union(*request_days.values())) if request_days else []
    if start_date and days:
        window = [d for d in window if d in set(_days(start_date, days))]

    def allowed(tasks):
        return [d for d in window if all(d in request_days[t.request_id] for t in tasks)]
    # A cancelled request gives up the work that is not done yet, so nobody is sent to do it.
    dropped = {t.id for t in state.tasks.values() if state.requests[t.request_id].status != "OPEN" and t.state != DONE}
    for visit in list(state.visits.values()):
        visit.task_ids = [i for i in visit.task_ids if i not in dropped]
        if not visit.task_ids:
            del state.visits[visit.id]
    for task_id in dropped:
        del state.tasks[task_id]
    for req in state.requests.values():
        if req.status == "OPEN":
            expand(state, req)

    # Plan again only when something that planning depends on has changed. Otherwise a second run, for
    # example after some deliveries are recorded, would reshuffle visits that workers are already following.
    signature = (
        tuple(sorted((t.id, t.reason == "OUTSIDE_AREA") for t in state.tasks.values())),
        tuple(sorted((r.id, r.start_date, r.days) for r in state.requests.values() if r.status == "OPEN")),
        tuple(window), repr(sorted(state.workers.items())),
        repr(sorted((f.id, f.lat, f.lon, sorted(f.stock.items())) for f in state.facilities.values())),
    )
    if getattr(state, "plan_signature", None) == signature:
        live = [t for t in state.tasks.values() if t.reason != "OUTSIDE_AREA"]
        return {"window": window, "tasks": len(live), "visits": len(state.visits), "changed": False,
                "assigned": sum(1 for t in live if t.state == ASSIGNED),
                "unassigned": sum(1 for t in live if t.state == UNASSIGNED), "seconds": round(time.time() - started, 3)}
    state.plan_signature = signature

    before = {t.id: (t.worker_id, t.date) for t in state.tasks.values() if t.state == ASSIGNED}
    todo = [t for t in state.tasks.values() if t.state in (OPEN, ASSIGNED, UNASSIGNED) and t.reason != "OUTSIDE_AREA"
            and state.requests[t.request_id].status == "OPEN"]
    todo_ids = {t.id for t in todo}
    for visit in list(state.visits.values()):
        visit.task_ids = [i for i in visit.task_ids if i not in todo_ids]
        if not visit.task_ids:
            del state.visits[visit.id]
    for t in todo:
        t.state, t.reason, t.visit_id, t.worker_id, t.date = OPEN, None, None, None, None

    ledger = _Ledger(state)
    for visit in state.visits.values():          # completed work still uses its stock and its slot
        done = [state.tasks[i] for i in visit.task_ids]
        ledger.take(visit.pickups, visit.worker_id, visit.date, sum(t.carry_units for t in done))

    by_household = defaultdict(list)
    for t in todo:
        by_household[t.household_id].append(t)
    # hardest first: cold chain, then households needing the most programmes
    groups = sorted(by_household.items(), key=lambda kv: (not any(t.needs_cold_chain for t in kv[1]),
                                                           -len({t.programme_id for t in kv[1]}), kv[0]))
    for household_id, tasks in groups:
        household = state.households[household_id]
        if _place(state, ledger, tasks, household, allowed(tasks), split=False) is None:
            continue
        # No single worker can do it all. Keep as many programmes together as possible, largest groups first.
        by_programme = defaultdict(list)
        for t in tasks:
            by_programme[t.programme_id].append(t)
        left = set(by_programme)
        size = max(1, len(left) - 1)
        while left and size >= 1:
            for combo in combinations(sorted(left), size):
                part = [t for pid in combo for t in by_programme[pid]]
                reason = _place(state, ledger, part, household, allowed(part), split=True)
                if reason is None:
                    left -= set(combo)
                    break
                if size == 1:
                    for t in part:
                        t.state, t.reason = UNASSIGNED, reason
                    left -= set(combo)
                    break
            else:
                size -= 1
                continue
            size = min(size, len(left))
    _order_routes(state)

    now = time.time()
    for req in state.requests.values():
        if req.status == "OPEN" and req.assigned_at is None:
            req.assigned_at = now
            log(state, "tasks_assigned", request_id=req.id, seconds=round(now - req.created_at, 3))
    for t in todo:
        if t.id in before and t.state == ASSIGNED and before[t.id] != (t.worker_id, t.date):
            log(state, "task_reassigned", task_id=t.id)
    for req in state.requests.values():
        if req.status == "OPEN":
            f = feasibility(state, req.id)
            log(state, "request_feasibility", request_id=req.id, verdict=f["verdict"], reasons=f["reasons"])
    return {"window": window, "tasks": len(todo), "visits": len(state.visits), "changed": True,
            "assigned": sum(1 for t in todo if t.state == ASSIGNED),
            "unassigned": sum(1 for t in todo if t.state == UNASSIGNED), "seconds": round(now - started, 3)}


# ---------------------------------------------------------------- outcomes and figures

def record_outcome(state: State, task_id: str, hcm_status: str, on_date: str) -> Task:
    task = state.tasks[task_id]
    task.state, task.hcm_status, task.completed_on = DONE, hcm_status, on_date
    log(state, "task_completed", task_id=task.id, delivered=hcm_status in DELIVERED_STATUSES,
        on_planned_date=task.date == on_date)
    return task


def feasibility(state: State, request_id: str) -> dict:
    tasks = [t for t in state.tasks.values() if t.request_id == request_id]
    placed = sum(1 for t in tasks if t.state in (ASSIGNED, DONE))
    reasons = Counter(t.reason for t in tasks if t.state == UNASSIGNED)
    verdict = "NO_ELIGIBLE_HOUSEHOLDS" if not tasks else (
        "DELIVERABLE" if placed == len(tasks) else "PARTLY_DELIVERABLE" if placed else "NOT_DELIVERABLE")
    return {"request_id": request_id, "verdict": verdict, "tasks": len(tasks), "placed": placed,
            "not_placed": len(tasks) - placed,
            "reasons": [{"reason": r, "tasks": n, "meaning": REASONS[r]} for r, n in reasons.most_common()]}


def coverage(state: State) -> dict:
    """Per programme and combined. Tasks outside a programme's own area are not in its eligible population."""
    eligible = [t for t in state.tasks.values() if t.reason != "OUTSIDE_AREA"
                and state.requests[t.request_id].status == "OPEN"]
    delivered = [t for t in eligible if t.hcm_status in DELIVERED_STATUSES]
    per = []
    for p in state.programmes.values():
        e = sum(1 for t in eligible if t.programme_id == p.id)
        d = sum(1 for t in delivered if t.programme_id == p.id)
        per.append({"programme_id": p.id, "name": p.name, "eligible": e, "delivered": d,
                    "coverage": round(d / e, 4) if e else None})
    by_household = defaultdict(list)
    for t in eligible:
        by_household[t.household_id].append(t)
    full = sum(1 for ts in by_household.values() if all(t.hcm_status in DELIVERED_STATUSES for t in ts))
    return {
        "programmes": per,
        "combined": {
            "needs_met": {"delivered": len(delivered), "eligible": len(eligible),
                          "value": round(len(delivered) / len(eligible), 4) if eligible else None,
                          "note": "Delivered tasks divided by all eligible tasks across programmes."},
            "households_fully_served": {"households": full, "eligible_households": len(by_household),
                                        "value": round(full / len(by_household), 4) if by_household else None,
                                        "note": "Households that received everything they were eligible for, "
                                                "divided by households eligible for anything."},
        },
    }


def telemetry(state: State) -> dict:
    ev = defaultdict(list)
    for e in state.events:
        ev[e["kind"]].append(e)
    waits = [e["seconds"] for e in ev["tasks_assigned"]]
    latest = {}
    for e in ev["request_feasibility"]:
        latest[e["request_id"]] = e
    # count only requests that are still open and asked for some work
    latest = {i: e for i, e in latest.items() if i in state.requests and state.requests[i].status == "OPEN"
              and e["verdict"] != "NO_ELIGIBLE_HOUSEHOLDS"}
    reasons = Counter()
    for e in latest.values():
        for r in e["reasons"]:
            reasons[r["reason"]] += r["tasks"]
    multi = sum(1 for v in state.visits.values() if len({state.tasks[i].programme_id for i in v.task_ids}) > 1)
    done = ev["task_completed"]
    views = ev["view_opened"]
    multi_sup = {e["supervisor_id"] for e in views if e.get("programmes", 0) > 1}
    combined_sup = {e["supervisor_id"] for e in views if e.get("programmes", 0) > 1 and e.get("view") == "combined"}
    return {
        "request_to_assignment_seconds": {"count": len(waits), "average": round(sum(waits) / len(waits), 3) if waits else None},
        "requests": {"deliverable": sum(1 for e in latest.values() if e["verdict"] == "DELIVERABLE"),
                     "not_fully_deliverable": sum(1 for e in latest.values() if e["verdict"] != "DELIVERABLE"),
                     "reasons": dict(reasons)},
        "visits": {"total": len(state.visits), "more_than_one_intervention": multi,
                   "share": round(multi / len(state.visits), 4) if state.visits else None},
        "tasks": {"completed": len(done), "on_planned_date": sum(1 for e in done if e["on_planned_date"]),
                  "reassigned": len(ev["task_reassigned"])},
        "combined_view": {"supervisors_with_more_than_one_programme": len(multi_sup),
                          "of_which_used_combined_view": len(combined_sup)},
    }
