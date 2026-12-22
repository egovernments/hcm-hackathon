"""What the API does for one day: run, read, decide, change the plan, check it, confirm it."""
from . import evaluate as evaluate_mod
from . import plan as plan_mod
from . import sample


class Refused(Exception):
    """A request that is understood but not allowed. Carries the HTTP status."""

    def __init__(self, message, status=409, **extra):
        super().__init__(message)
        self.status, self.extra = status, extra


class Days:
    def __init__(self, store, rules, facts_for=sample.day_facts, today=sample.TODAY, known_days=sample.days):
        self.store, self.rules, self.facts_for, self.today, self.known_days = store, rules, facts_for, today, known_days

    # reading
    def _day(self, day):
        if day not in self.known_days():
            raise Refused(f"There is no Day {day}.", 404)
        return day

    def _editable(self, day):
        if self._day(day) < self.today:
            raise Refused(f"Day {day} is closed. Earlier days can be viewed, not changed.")

    def run(self, day, include_late=False):
        """Read the day, evaluate the rules and store the result. Decisions are kept, by recommendation key."""
        facts = self.facts_for(self._day(day), include_late=include_late)
        recs = evaluate_mod.evaluate(self.rules, facts)
        self.store.add_run(day, facts, recs, self.rules["version"], include_late)
        return self.view(day)

    def _state(self, day):
        run = self.store.latest_run(self._day(day))
        if run is None:
            self.run(day)
            run = self.store.latest_run(day)
        recs = run["recommendations"] + self.store.own(day)
        return run, recs, self.store.decisions(day), self.store.changes(day)

    def view(self, day):
        run, recs, decisions, changes = self._state(day)
        facts = run["facts"]
        versions = self.store.versions(day)
        return dict(
            day=day, today=self.today, editable=day >= self.today, source=run["source"],
            run=dict(number=run["run_no"], at=run["at"], include_late=run["include_late"], rules_version=run["rules_version"]),
            teams=facts["teams"],
            recommendations=[dict(r, decision=decisions.get(r["key"])) for r in recs],
            open=sum(1 for r in recs if r["key"] not in decisions),
            plan=dict(teams=plan_mod.build(facts, recs, decisions, changes), changes=changes,
                      check=plan_mod.check(facts, recs, decisions, changes),
                      versions=[dict(version=v["version"], at=v["at"], total=v["total"]) for v in versions],
                      confirmed=bool(versions) and versions[-1]["changes"] == changes and versions[-1]["decisions"] == _acts(decisions)))

    # deciding
    def decide(self, day, key, action, note="", confirmed=False):
        self._editable(day)
        _, recs, _, _ = self._state(day)
        rec = next((r for r in recs if r["key"] == key), None)
        if rec is None:
            raise Refused("No such recommendation for this day.", 404)
        if not isinstance(action, int) or isinstance(action, bool) or not 0 <= action < len(rec["actions"]):
            raise Refused("No such action for this recommendation.", 400)
        if rec["actions"][action].get("needs_confirmation") and not confirmed:
            raise Refused("This action affects a person's pay or record. Confirm it to go ahead.", 409, needs_confirmation=True)
        self.store.decide(day, key, action, str(note)[:500])
        return self.view(day)

    def undo(self, day, key):
        self._editable(day)
        self.store.undo(day, key)
        return self.view(day)

    def add_own(self, day, what, team=None, children=0):
        """The supervisor's own recommendation. It can add children to one team's target for tomorrow."""
        self._editable(day)
        run, _, _, _ = self._state(day)
        what = str(what or "").strip()[:300]
        if not what:
            raise Refused("Say what should be done.", 400)
        ids = [t["id"] for t in run["facts"]["teams"]]
        if team is not None and team not in ids:
            raise Refused("No such team.", 400)
        if not isinstance(children, int) or isinstance(children, bool) or not 0 <= children <= 2000:
            raise Refused("Children must be a whole number from 0 to 2000.", 400)
        action = dict(label="Add to tomorrow's plan")
        if team and children:
            action.update(fx={team: children}, team=team)
        rec = self.store.add_own(day, dict(rule_id="own", rule_version=0, name="Added by the supervisor", severity="medium",
                                            place=team or "All teams", what=what, evidence=[], risk="", actions=[action]))
        self.store.decide(day, rec["key"], 0)
        return self.view(day)

    # the plan
    def _clean(self, facts, body):
        ids = [t["id"] for t in facts["teams"]]
        adjust, moves = {}, []
        body = body if isinstance(body, dict) else {}
        for tid, n in (body.get("adjust") or {}).items():
            if tid not in ids or not isinstance(n, int) or isinstance(n, bool) or abs(n) > 5000:
                raise Refused("A change must name a team and a whole number.", 400)
            if n:
                adjust[tid] = n
        for m in body.get("moves") or []:
            ok = isinstance(m, dict) and m.get("from") in ids and m.get("to") in ids and m.get("from") != m.get("to") \
                and isinstance(m.get("n"), int) and not isinstance(m.get("n"), bool) and 0 < m["n"] <= 5000
            if not ok:
                raise Refused("A move must name two different teams and a number above zero.", 400)
            moves.append({"from": m["from"], "to": m["to"], "n": m["n"]})
        return dict(adjust=adjust, moves=moves)

    def validate(self, day, body=None):
        """Check a plan without saving it. With no body, checks the saved changes."""
        run, recs, decisions, changes = self._state(day)
        if body is not None:
            changes = self._clean(run["facts"], body)
        return dict(teams=plan_mod.build(run["facts"], recs, decisions, changes), changes=changes,
                    check=plan_mod.check(run["facts"], recs, decisions, changes))

    def set_plan(self, day, body):
        self._editable(day)
        run, _, _, _ = self._state(day)
        self.store.set_changes(day, self._clean(run["facts"], body))
        return self.view(day)

    def confirm(self, day):
        self._editable(day)
        run, recs, decisions, changes = self._state(day)
        check = plan_mod.check(run["facts"], recs, decisions, changes)
        if check["problems"]:
            raise Refused("The plan has a problem that must be fixed before it can be confirmed.", 409, check=check)
        teams = plan_mod.build(run["facts"], recs, decisions, changes)
        self.store.add_version(day, dict(
            total=check["total"], warnings=check["warnings"], changes=changes, decisions=_acts(decisions),
            teams=[dict(id=t["id"], target=t["target"], parts=t["parts"], tell=t["tell"]) for t in teams]))
        return self.view(day)


def _acts(decisions):
    return {k: v["action"] for k, v in sorted(decisions.items())}
