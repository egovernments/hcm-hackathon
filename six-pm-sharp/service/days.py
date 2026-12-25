"""What the API does for one day: run, read, decide, change the plan, check it, confirm it."""
import math

from . import evaluate as evaluate_mod
from . import hourly as hourly_mod
from . import live as live_mod
from . import plan as plan_mod
from . import planning, ruleset, sample

UPWARD = dict(district_supervisor="District supervisor", campaign_manager="Campaign manager")
MAX_EXTRA_DAYS = 14  # the most days one campaign can be extended by (assumed)


class Refused(Exception):
    """A request that is understood but not allowed. Carries the HTTP status."""

    def __init__(self, message, status=409, **extra):
        super().__init__(message)
        self.status, self.extra = status, extra


class Days:
    def __init__(self, store, rules, facts_for=sample.day_facts, today=sample.TODAY, known_days=sample.days, live_for=live_mod.sample_live, allow_reset=False,
                 campaign=None, hour_facts_for=hourly_mod.sample_hour_facts, types=None, plan_for=sample.plan_info):
        self.store, self.rules, self.facts_for, self.known_days = store, rules, facts_for, known_days
        self._start, self._moved = today, None  # today: a day number, or a function that works it out from the campaign's dates
        self.live_for, self.allow_reset = live_for, allow_reset
        # key: which campaign the rule settings belong to. type: which prepared rule set it gets.
        self.campaign_of = campaign or dict(key="sample-smc", name="Sample campaign", type="SMC")
        self.hour_facts_for = hour_facts_for
        self.plan_for = plan_for  # the campaign as planned before Day 1: teams, people, stock issued. None when the source has none.
        self.types = types  # the administrator's rule sets by campaign type (typesets.TypeSets), when the service keeps them

    # which campaign day counts as today
    @property
    def today(self):
        return self._moved if self._moved is not None else self._started()

    @today.setter
    def today(self, day):
        self._start, self._moved = day, None

    def _started(self):
        return self._start() if callable(self._start) else self._start

    def clock(self):
        """Which day is today, where that comes from, and whether a demonstration may move it."""
        return dict(today=self.today, starts_at=self._started(), days=list(self.known_days()), moved=self._moved is not None, can_move=self.allow_reset)

    def move_today(self, day=None):
        """Move today to another campaign day for a demonstration, or back (no day). The data is not changed: later days are only shown or hidden."""
        if not self.allow_reset:
            raise Refused("Today follows the campaign's dates. Start the service with DEMO_RESET=1 to move it for a demonstration.")
        if day is not None and (isinstance(day, bool) or not isinstance(day, int) or day not in self.known_days()):
            raise Refused("Give a day of this campaign.")
        self._moved = None if day == self._started() else day
        return self.clock()

    # the rules of this campaign
    def _doc(self):
        """The rules document this campaign starts from: the file, with the administrator's sets by campaign type."""
        return self.types.doc() if self.types else self.rules

    def _rules(self):
        return ruleset.effective(self._doc(), self.campaign_of["type"], self.store.rule_settings(self.campaign_of["key"]))

    def rules_config(self):
        doc = self._doc()
        key, entry = ruleset.type_of(doc, self.campaign_of["type"])
        listed = ruleset.describe(doc, self.campaign_of["type"], self.store.rule_settings(self.campaign_of["key"]))
        return dict(campaign=self.campaign_of["name"], campaign_type=key, campaign_type_name=entry["name"], rules_version=self.rules["version"],
                    hourly_check=self.hour_facts_for is not None, today=self.today, applies="from the next run and the next hourly check",
                    rules=listed, on=sum(1 for r in listed if r["enabled"]), off=sum(1 for r in listed if not r["enabled"]),
                    changed=sum(1 for r in listed if r["changed"]))

    def set_rule(self, rule_id, body, by=""):
        """Switch one rule on or off, or change its thresholds, for this campaign."""
        current = self.store.rule_settings(self.campaign_of["key"]).get(rule_id)
        try:
            s = ruleset.clean(self._doc(), self.campaign_of["type"], rule_id, body, current)
        except ruleset.SettingRefused as e:
            raise Refused(str(e), 400) from None
        if s["enabled"] and not s["thresholds"]:
            self.store.reset_rule_settings(self.campaign_of["key"], rule_id)  # same as the default: keep nothing
        else:
            self.store.set_rule_setting(self.campaign_of["key"], rule_id, s["enabled"], s["thresholds"], by)
        return self.rules_config()

    def reset_rules(self, rule_id=None):
        if rule_id is not None and rule_id not in ruleset.defaults(self._doc(), self.campaign_of["type"]):
            raise Refused("This rule is not part of the set for this campaign type.", 400)
        self.store.reset_rule_settings(self.campaign_of["key"], rule_id)
        return self.rules_config()

    # the plan before Day 1
    def plan(self):
        """How the campaign is meant to go, what is not ready before Day 1, and a plan for a day that allows for it."""
        if self.plan_for is None:
            raise Refused("The plan before Day 1 is not available on this data source.", 404)
        info = dict(self.plan_for(), type=self.campaign_of["type"])
        return dict(planning.build(info), today=self.today, days_known=list(self.known_days()))

    # the hourly check
    def check(self, day, hour=None):
        """Evaluate the hourly rules on what has arrived by the hour. A new finding becomes one alert for the supervisor."""
        if self.hour_facts_for is None:
            raise Refused("The hourly check is not available on this data source.", 404)
        self._editable(day, late=False)
        try:
            hour = hourly_mod.clamp(hourly_mod.DAY_END if hour is None else hour)
        except (TypeError, ValueError, OverflowError):
            raise Refused("'hour' must be a whole number.", 400) from None
        rules = self._rules()
        hourly = dict(rules, rules=[r for r in rules["rules"] if r.get("check") == "hourly"])
        recs = evaluate_mod.evaluate(hourly, self.hour_facts_for(day, hour))
        new = [a for a in (hourly_mod.alert(r, hour) for r in recs) if self.store.add_alert(day, hour, a)]
        return dict(day=day, hour=f"{hour:02d}:00", checked=[r["id"] for r in hourly["rules"]], new=new, **self.alerts(day))

    def alerts(self, day):
        found = self.store.alerts(self._day(day))
        return dict(alerts=found, unseen=sum(1 for a in found if not a["seen"]))

    def alerts_seen(self, day):
        self.store.mark_alerts_seen(self._day(day))
        return self.alerts(day)

    def live(self, day):
        """Today so far: where each team and person stands part-way through the day. Read each time, not stored."""
        if self.live_for is None:
            raise Refused("Today so far is not available on this data source.", 404)
        return self.live_for(self._day(day))

    # reading
    def _day(self, day):
        if day not in self.known_days():
            raise Refused(f"There is no Day {day}.", 404)
        if day > self.today:
            raise Refused(f"Day {day} has not started. Today is Day {self.today}.", 404)
        return day

    def _late(self, day):
        """Yesterday stays open while no plan for today was confirmed on it. The evening was not finished (the screen
        was not opened, or teams had not synced), so the plan can still be made the next morning from that day."""
        return 1 <= day == self.today - 1 and not self.store.versions(day)

    def _plan_missing(self, day):
        """Today has no confirmed plan: none was confirmed on the day before, or in the preparation for Day 1."""
        if day != self.today:
            return None
        if day > 1:
            return None if self.store.versions(day - 1) else dict(from_day=day - 1)
        return None if self.plan_for is None or self.store.versions(0) else dict(from_day=0)

    def _editable(self, day, late=True):
        """Earlier days are closed. Yesterday stays open for its decisions and its plan (late) while that plan is not confirmed."""
        if self._day(day) < self.today and not (late and self._late(day)):
            raise Refused(f"Day {day} is closed. Earlier days can be viewed, not changed.")

    def run(self, day, include_late=False):
        """Read the day, evaluate the rules and store the result. Decisions are kept, by recommendation key."""
        facts = self._extended(day, self.facts_for(self._day(day), include_late=include_late))
        recs = evaluate_mod.evaluate(self._rules(), facts)
        self.store.add_run(day, facts, recs, self.rules["version"], include_late)
        self._keep_ledger(day, facts)
        return self.view(day)

    # the campaign extended: more days for the same children
    def _extended(self, day, facts):
        """The day's facts once an extension is in force: the new end, the unchanged target, and from the day after
        the extension each team's plan for the day as recalculated from what was left."""
        ext = self.store.extension_for(day)
        if not ext:
            return facts
        facts = dict(facts, total_days=ext["total_days"], planned_days=ext["planned_days"], campaign_target=ext["campaign_target"])
        if day > ext["day"]:
            spread = self._spread(day - 1) or {}
            facts["teams"] = [dict(t, planned_before=t["planned"], planned=spread[t["id"]]["target"]) if t["id"] in spread else t
                              for t in facts["teams"]]
        return facts

    def _done_through(self, day):
        """Each team's children reached up to and including a day, as each day's latest run counted them."""
        done = {}
        for d in [d for d in self.known_days() if d <= day]:
            for t in self._state(d)[0]["facts"]["teams"]:
                done[t["id"]] = done.get(t["id"], 0) + t["done"]
        return done

    def _arrears(self, day):
        """Each team's children planned on the days before this one and not reached: what it still owes from earlier.
        A day above plan pays earlier arrears off; a team never has less than none. A day a team sent no data for is
        unknown on its own evening, not a zero. Once a later day has started and still nothing has arrived for it,
        the day counts as not reached: otherwise that work would be asked of nobody."""
        owed, missing = {}, self._never_arrived(day)
        for d in [d for d in self.known_days() if d < day]:
            for t in self._state(d)[0]["facts"]["teams"]:
                if t.get("sync") == "none":
                    owed[t["id"]] = owed.get(t["id"], 0) + (t["planned"] if d in missing.get(t["id"], []) else 0)
                    continue
                owed[t["id"]] = owed.get(t["id"], 0) + t["planned"] - t["done"]
        return {tid: max(0, n) for tid, n in owed.items()}

    def _never_arrived(self, day):
        """For each team the earlier days whose data had not arrived at that day's run and has not arrived since."""
        found = {}
        for d in [d for d in self.known_days() if d < day]:
            silent = [t["id"] for t in self._state(d)[0]["facts"]["teams"] if t.get("sync") == "none"]
            if not silent:
                continue
            now = self._sync_now(d)
            if now is None:
                continue
            for tid in silent:
                if now.get(tid) == "none":
                    found.setdefault(tid, []).append(d)
        return found

    def _sync_now(self, d):
        """Each team's sync state for a day as the source has it now: late records may have come in without a new run
        of that day. None when the source cannot be read just now: then no day is counted as lost."""
        try:
            return {t["id"]: t.get("sync") for t in self.facts_for(d, include_late=True)["teams"]}
        except Exception:
            return None

    def _owed(self, day, facts):
        """For tomorrow's plan: what each team still owes from the days before this one, and the days left after it."""
        left = (facts.get("total_days") or 0) - day
        if left <= 0:
            return None
        missing = self._never_arrived(day)
        return {tid: dict(arrears=n, days=left, missing=missing.get(tid, [])) for tid, n in self._arrears(day).items()}

    def _spread(self, day):
        """After an extension: each team's children still to reach, spread evenly over the days left after this day."""
        ext = self.store.extension_for(day)
        left = ext["total_days"] - day if ext else 0
        if left <= 0:
            return None
        done = self._done_through(day)
        out = {}
        for tid, goal in ext["team_targets"].items():
            pending = max(0, goal - done.get(tid, 0))
            out[tid] = dict(pending=pending, days=left, target=math.ceil(pending / left))
        return out

    def _keep_ledger(self, day, facts):
        """Save each team's target for the day and what it achieved, together. The target is what the team was told:
        the confirmed plan of the day before when there is one, else the day's plan."""
        before = self.store.versions(day - 1) if day >= 1 else []
        told = {t["id"]: t["target"] for t in before[-1]["teams"]} if before else {}
        rows = []
        for t in facts["teams"]:
            basis = (f"plan of Day {day - 1}, version {before[-1]['version']}" if t["id"] in told
                     else "recalculated after the extension" if "planned_before" in t else "campaign plan")
            rows.append(dict(team=t["id"], planned=t.get("planned_before", t["planned"]), target=told.get(t["id"], t["planned"]),
                             achieved=t["done"], basis=basis))
        self.store.set_ledger(day, rows)

    def _told(self, day):
        """What the plan confirmed on the day before gave each team for this day. None when no plan was confirmed."""
        before = self.store.versions(day - 1) if day >= 1 else []
        if not before:
            return None
        late = dict(late=True) if before[-1].get("late") else {}  # confirmed the day after, not the evening before
        return dict(day=day - 1, version=before[-1]["version"], targets={t["id"]: t["target"] for t in before[-1]["teams"]}, **late)

    def _hand_over(self, day):
        """The plan for this day changed after the day was already run (a demonstration can open a day early): its kept
        targets are written again, or they would stay those of the campaign plan."""
        run = self.store.latest_run(day)
        if run:
            self._keep_ledger(day, run["facts"])

    def extend(self, extra, reason="", by=""):
        """Add days to the campaign from today. The target stays; what is left is spread over the days left."""
        if not isinstance(extra, int) or isinstance(extra, bool) or not 1 <= extra <= MAX_EXTRA_DAYS:
            raise Refused(f"Give the number of days to add: a whole number from 1 to {MAX_EXTRA_DAYS}.", 400)
        day = self.today
        run = self._state(day)[0]
        facts, now = run["facts"], self.store.extension_for(day)
        planned_days = now["planned_days"] if now else facts["total_days"]
        if facts["total_days"] + extra > planned_days + MAX_EXTRA_DAYS:
            raise Refused(f"A campaign can be extended by {MAX_EXTRA_DAYS} days in all.", 400)
        was_total = facts["total_days"]  # a second extension adds to the first
        targets = now["team_targets"] if now else {t["id"]: t["planned"] * planned_days for t in facts["teams"]}
        self.store.add_extension(day, was_total + extra - planned_days, was_total + extra, dict(
            reason=str(reason or "").strip()[:300], planned_days=planned_days, campaign_target=sum(targets.values()), team_targets=targets), by)
        self.run(day, include_late=run["include_late"])  # the risks and the plan are worked out again with the new end
        return self.campaign()

    def undo_extension(self):
        """Take back an extension decided today. One decided on an earlier day stays: plans were made with it."""
        now = self.store.extension_for(self.today)
        if not now:
            raise Refused("This campaign has not been extended.", 404)
        if now["day"] != self.today:
            raise Refused(f"The extension was decided on Day {now['day']}, which is closed.")
        include_late = self._state(self.today)[0]["include_late"]
        self.store.remove_extension(now["id"])
        self.run(self.today, include_late=include_late)
        return self.campaign()

    def schedule(self, upto=None):
        """Every day of the campaign: target and achieved together for the days run, and the target of the days still to come."""
        upto = self.today if upto is None else upto
        for d in [d for d in self.known_days() if d <= upto]:
            self._state(d)  # a day that has a run has its rows
        rows, by_day = self.store.ledger(), {}
        for r in rows:
            if r["day"] <= upto:
                by_day.setdefault(r["day"], []).append(r)
        facts = self._state(upto)[0]["facts"]
        names = {t["id"]: t["name"] for t in facts["teams"]}
        ext, spread = self.store.extension_for(upto), self._spread(upto)
        out = []
        for d in range(1, (facts.get("total_days") or upto) + 1):
            if d in by_day:
                teams = [dict(id=r["team"], name=names.get(r["team"], r["team"]), planned=r["planned"], target=r["target"],
                              achieved=r["achieved"], basis=r["basis"]) for r in by_day[d]]
                out.append(dict(day=d, state="today" if d == upto else "closed", target=sum(t["target"] for t in teams),
                                achieved=sum(t["achieved"] for t in teams), teams=teams))
            elif d > upto:
                planned = {t["id"]: t.get("planned_before", t["planned"]) for t in facts["teams"]}
                extra = bool(ext) and d > ext["planned_days"]
                teams = [dict(id=tid, name=names[tid], planned=0 if extra else planned[tid], target=spread[tid]["target"] if spread else planned[tid],
                              achieved=None, basis="recalculated after the extension" if spread else "campaign plan") for tid in sorted(names)]
                out.append(dict(day=d, state="added" if extra else "to come", target=sum(t["target"] for t in teams), achieved=None, teams=teams))
        return out

    def _state(self, day):
        run = self.store.latest_run(self._day(day))
        if run is None:
            self.run(day)
            run = self.store.latest_run(day)
        recs = run["recommendations"] + self.store.own(day)
        return run, recs, self._standing(recs, self.store.decisions(day)), self.store.changes(day)

    @staticmethod
    def _standing(recs, decisions):
        """The decisions that still mean what was chosen. A later run can offer other actions for the same risk; a
        decision whose action is no longer the one chosen is left out, so the risk is open again and not acted on wrongly."""
        acts = {r["key"]: r["actions"] for r in recs}
        def holds(key, d):
            a = acts.get(key)
            return a is None or not d.get("label") or (d["action"] < len(a) and a[d["action"]].get("label", "") == d["label"])
        return {k: d for k, d in decisions.items() if holds(k, d)}

    def view(self, day, published=False):
        """The day as the person preparing the plan sees it. With `published`: as the health facility supervisor sees
        it, with the decisions and the plan as last confirmed and nothing of what is still being prepared."""
        run, recs, decisions, changes = self._state(day)
        facts = run["facts"]
        versions = self.store.versions(day)
        last = versions[-1] if versions else None
        if published:
            decisions = {k: d for k, d in decisions.items() if last and last["decisions"].get(k) == d["action"]}
            changes = last["changes"] if last else dict(adjust={}, moves=[])
        spread, ext = self._spread(day), self.store.extension_for(day)
        last_day = bool(facts.get("total_days")) and day >= facts["total_days"]
        current = bool(last) and last.get("total_days", facts.get("total_days")) == facts.get("total_days")
        shown = [dict(r, decision=decisions.get(r["key"]), follow_up=_follow_up(r, decisions.get(r["key"]), run["run_no"])) for r in recs]
        teams = plan_mod.build(facts, recs, decisions, changes, spread=spread, owed=self._owed(day, facts))
        # A team's card says what tomorrow would be with nothing decided: that includes its share of earlier arrears.
        taken = {t["id"]: t["owed"]["taken"] for t in teams if t.get("owed") and t["owed"]["taken"]}
        for r in shown:
            extra = taken.get(r["key"].split(":")[-1])
            if extra:
                r["evidence"] = [dict(e, value=str(int(e["value"]) + extra)) if e["label"] == "tomorrow as is" and e["value"].isdigit() else e
                                 for e in r["evidence"]]
        same = current and last["changes"] == changes and last["decisions"] == _acts(decisions)
        # Data that arrived after the plan was confirmed can move a target. The confirmed version is then not what the
        # figures say any more: it stays with the teams, and the difference is shown until a new version is confirmed.
        moved = _moved(last, teams) if same else []
        if published and last and current:
            teams = _as_sent(last, teams)
        for r in shown:
            r["history"] = self._history(day, r)
            r["state"] = _lifecycle(r)
        return dict(
            day=day, today=self.today, editable=(day >= self.today or self._late(day)) and not published,
            late=self._late(day), plan_missing=self._plan_missing(day), role="viewer" if published else "planner", source=run["source"],
            campaign_target=facts.get("campaign_target"),
            extension=dict(day=ext["day"], extra_days=ext["extra_days"], total_days=ext["total_days"], planned_days=ext["planned_days"],
                           at=ext["at"], reason=ext["reason"]) if ext else None,
            campaign=facts.get("campaign", ""), total_days=facts.get("total_days"), not_read=facts.get("not_read", []), done_before=facts.get("done_before", 0),
            arrears=self._arrears(day), outcomes=facts.get("outcomes"), told=self._told(day),
            run=dict(number=run["run_no"], at=run["at"], include_late=run["include_late"], rules_version=run["rules_version"]),
            teams=facts["teams"],
            recommendations=shown,
            open=sum(1 for r in recs if r["key"] not in decisions),
            no_reply=sum(1 for r in shown if r["follow_up"] and r["follow_up"]["status"] == "no_reply"),
            resolved=self._resolved(day, recs, decisions),
            came_back=sum(1 for r in shown if r["state"] == "came_back"),
            plan=dict(teams=teams, changes=changes,
                      check=plan_mod.check(facts, recs, decisions, changes, spread=spread, owed=self._owed(day, facts)),
                      spread=spread,
                      versions=[dict(version=v["version"], at=v["at"], total=v["total"]) for v in versions],
                      # A plan confirmed before the campaign was extended no longer holds: its targets were worked out for the old end.
                      outdated=bool(last) and not current,
                      waiting=published and not (last and current),
                      # The last day has no next day: what is still to reach can only be planned by adding days.
                      last_day=last_day, left=self.campaign()["left"] if last_day else None,
                      published=dict(version=last["version"], at=last["at"], total=last["total"], not_synced=last.get("not_synced", []),
                                     late=bool(last.get("late"))) if last else None,
                      new_data=dict(version=last["version"], teams=moved) if moved else None,
                      sent=_sent(self.store.notices(day), last["version"]) if last else None,
                      confirmed=same and not moved))

    def _history(self, day, rec):
        """Whether a risk is new today or was already raised on an earlier day, and what was decided the last time."""
        if rec["rule_id"] == "own":
            return dict(tag="new", label="Added today", first_day=day, days_raised=1, last=None)
        for d in self.known_days():  # an earlier day that was never opened has no run yet
            if d < day and self.store.latest_run(d) is None:
                self.run(d)
        earlier = self.store.earlier_days(day, rec["key"])
        if not earlier:
            return dict(tag="new", label="New today", first_day=day, days_raised=1, last=None)
        last_day = earlier[-1]
        d = self.store.decisions(last_day).get(rec["key"])
        was = self.store.earlier_recommendation(last_day, rec["key"])
        action = was["actions"][d["action"]]["label"] if d and was and d["action"] < len(was["actions"]) else None
        return dict(tag="came_back", label=f"Came back, day {len(earlier) + 1}", first_day=earlier[0],
                    days_raised=len(earlier) + 1, last=dict(day=last_day, action=action))

    def _resolved(self, day, recs, decisions):
        """Decided risks that the latest run no longer raises."""
        current = {r["key"] for r in recs}
        out = []
        for key, d in sorted(decisions.items()):
            if key in current:
                continue
            rec = self.store.earlier_recommendation(day, key)
            if rec:
                out.append(dict(key=key, name=rec["name"], place=rec["place"], action=rec["actions"][d["action"]]["label"]))
        return out

    def summary(self, day, published=False):
        """What went well, what went badly and what was done, from the day's run and decisions."""
        v = self.view(day, published)
        teams = v["teams"]
        met = [t for t in teams if t["sync"] != "none" and t["done"] >= t["planned"] * (1 - plan_mod.BUFFER)]
        below = [t for t in teams if t["sync"] != "none" and t not in met]
        silent = [t for t in teams if t["sync"] == "none"]
        planned, done = sum(t["planned"] for t in teams), sum(t["done"] for t in teams)
        well = [f"{t['name']} reached {t['done']} of {t['planned']}." for t in met]
        well += [f"{r['name']} in {r['place']} is no longer raised after: {r['action']}." for r in v["resolved"]]
        badly = [f"{t['name']} reached {t['done']} of {t['planned']}, {t['planned'] - t['done']} short." for t in below]
        badly += [f"{t['name']} sent no data." for t in silent]
        badly += [r["what"] for r in v["recommendations"] if r["severity"] in ("critical", "high") and r["rule_id"] not in ("coverage_below_plan", "nothing_received")]
        back = [dict(key=r["key"], name=r["name"], place=r["place"], days_raised=r["history"]["days_raised"],
                     first_day=r["history"]["first_day"], last=r["history"]["last"])
                for r in v["recommendations"] if r["history"]["tag"] == "came_back"]
        decided = [dict(key=r["key"], name=r["name"], place=r["place"], action=r["actions"][r["decision"]["action"]]["label"],
                        note=r["decision"]["note"], follow_up=(r["follow_up"] or {}).get("status"))
                   for r in v["recommendations"] if r["decision"]]
        versions = v["plan"]["versions"]
        return dict(day=day, source=v["source"], run=v["run"],
                    totals=dict(planned=planned, done=done, percent=round(100 * done / planned) if planned else 0,
                                teams=len(teams), teams_met=len(met), teams_below=len(below), teams_no_data=len(silent)),
                    went_well=well, went_badly=badly, decided=decided,
                    still_open=[dict(key=r["key"], name=r["name"], place=r["place"], severity=r["severity"])
                                for r in v["recommendations"] if not r["decision"]],
                    no_reply=v["no_reply"], came_back=back,
                    plan=dict(confirmed=v["plan"]["confirmed"], version=versions[-1]["version"] if versions else None,
                              total=v["plan"]["check"]["total"]))

    def campaign(self):
        """Reach per day, each team's total and the risks raised and decided, from the stored runs up to today.

        days and teams count each day as of its own run. done, left, percent and finish_day also count arrived_later:
        records of earlier days that reached the server after that day's run.
        """
        days, team_totals, total_days, planned_day = [], {}, None, 0
        for day in [d for d in self.known_days() if d <= self.today]:
            run, recs, decisions, _ = self._state(day)
            teams, total_days = run["facts"]["teams"], run["facts"]["total_days"]
            planned_day = sum(t["planned"] for t in teams)
            done = sum(t["done"] for t in teams)
            days.append(dict(day=day, planned=planned_day, done=done, percent=round(100 * done / planned_day) if planned_day else 0,
                             risks=len(recs), decided=sum(1 for r in recs if r["key"] in decisions),
                             open=sum(1 for r in recs if r["key"] not in decisions)))
            for t in teams:
                row = team_totals.setdefault(t["id"], dict(id=t["id"], name=t["name"], planned=0, done=0))
                row["planned"] += t["planned"]
                row["done"] += t["done"]
        # Earlier days as the latest run knew them: records that arrived after a day's own run count here, as they do in the rules.
        at_runs = sum(d["done"] for d in days)
        later = max(0, run["facts"].get("done_before", 0) - sum(d["done"] for d in days[:-1])) if days else 0
        done = at_runs + later
        ext = self.store.extension_for(self.today) if days else None
        target = ext["campaign_target"] if ext else planned_day * (total_days or 0)
        pace = done / len(days) if days else 0
        return dict(source=self.store.latest_run(days[-1]["day"])["source"] if days else None, today=self.today, total_days=total_days,
                    planned_days=ext["planned_days"] if ext else total_days,
                    extension=dict(day=ext["day"], extra_days=ext["extra_days"], at=ext["at"], reason=ext["reason"]) if ext else None,
                    schedule=self.schedule() if days else [],
                    target=target, done=done, arrived_later=later, left=max(0, target - done), percent=round(100 * done / target) if target else 0,
                    finish_day=math.ceil(target / pace) if pace else None,
                    days=days, teams=sorted(team_totals.values(), key=lambda t: t["id"]))

    def reset(self, day):
        """Start the day again: its runs, decisions and plan are removed. On real data only when the demo switch allows it."""
        self._editable(day, late=False)
        run = self.store.latest_run(day)
        if run and run["source"] != "sample" and not self.allow_reset:
            raise Refused("A day on real data cannot be reset. Start the service with DEMO_RESET=1 to allow it.")
        self.store.reset(day)
        self._hand_over(day + 1)  # the plan for the next day is gone with it
        return self.run(day)

    # deciding
    def decide(self, day, key, action, note="", confirmed=False, by=""):
        self._editable(day)
        _, recs, _, _ = self._state(day)
        rec = next((r for r in recs if r["key"] == key), None)
        if rec is None:
            raise Refused("No such recommendation for this day.", 404)
        if not isinstance(action, int) or isinstance(action, bool) or not 0 <= action < len(rec["actions"]):
            raise Refused("No such action for this recommendation.", 400)
        if rec["actions"][action].get("needs_confirmation") and not confirmed:
            raise Refused("This action affects a person's pay or record. Confirm it to go ahead.", 409, needs_confirmation=True)
        self.store.decide(day, key, action, str(note)[:500], self.store.latest_run(day)["run_no"], by, label=rec["actions"][action].get("label", ""))
        return self.view(day)

    def undo(self, day, key):
        self._editable(day)
        self.store.undo(day, key)
        return self.view(day)

    def add_own(self, day, what, team=None, children=0, up=None, by=""):
        """The supervisor's own recommendation: to a team, or upward (`up`). It can add children to one team's target
        for tomorrow. One addressed to a team is sent to the team as a notice at once, and is again part of what that team is told when the plan is confirmed."""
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
        if up is not None and (up not in UPWARD or team is not None):
            raise Refused("An upward recommendation goes to the district supervisor or the campaign manager, not to a team.", 400)
        action = dict(label="Add to tomorrow's plan")
        if team:
            action.update(team=team, tell_team=what)
        if team and children:
            action.update(fx={team: children})
        if up:
            action.update(up=up)
        rec = self.store.add_own(day, dict(rule_id="own", rule_version=0, name="Added by the supervisor", severity="medium",
                                            place=team or (UPWARD[up] if up else "All teams"), what=what, evidence=[], risk="", actions=[action]))
        self.store.decide(day, rec["key"], 0, by=by)
        if team:
            # A message to a team goes out now, not only with the confirmed plan: to the team and, so that the health
            # facility supervisor knows what the team was told, to that supervisor. Version 0 marks a message of the day.
            name = next(t["name"] for t in run["facts"]["teams"] if t["id"] == team)
            body = dict(title=f"Message from the district supervisor for {name}", lines=[what], own=rec["key"])
            self.store.add_notices(day, 0, [dict(to_kind="team", to_id=team, body=body), dict(to_kind="facility", to_id="", body=body)])
        return self.view(day)

    def remove_own(self, day, key):
        self._editable(day)
        if not self.store.remove_own(day, str(key or "")):
            raise Refused("No such recommendation of your own for this day.", 404)
        self.store.drop_notices(day, str(key))  # the message is taken back with it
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
        spread = self._spread(day)
        return dict(teams=plan_mod.build(run["facts"], recs, decisions, changes, spread=spread, owed=self._owed(day, run["facts"])), changes=changes,
                    check=plan_mod.check(run["facts"], recs, decisions, changes, spread=spread, owed=self._owed(day, run["facts"])))

    def set_plan(self, day, body):
        self._editable(day)
        run, _, _, _ = self._state(day)
        self.store.set_changes(day, self._clean(run["facts"], body))
        return self.view(day)

    def confirm(self, day, by=""):
        """Confirm the plan. From then on the health facility supervisor sees it, and a notice goes to that supervisor
        and to every team. The notices are kept here and shown on the screens; nothing is sent to a phone."""
        self._editable(day)
        run, recs, decisions, changes = self._state(day)
        if run["facts"].get("total_days") and day >= run["facts"]["total_days"]:
            raise Refused(f"Day {day} is the last day of the campaign, so there is no next day to plan. Add days to plan the children still to reach.", 409)
        spread = self._spread(day)
        check = plan_mod.check(run["facts"], recs, decisions, changes, spread=spread, owed=self._owed(day, run["facts"]))
        if check["problems"]:
            raise Refused("The plan has a problem that must be fixed before it can be confirmed.", 409, check=check)
        teams = plan_mod.build(run["facts"], recs, decisions, changes, spread=spread, owed=self._owed(day, run["facts"]))
        version = self.store.add_version(day, dict(
            total=check["total"], warnings=check["warnings"], changes=changes, decisions=_acts(decisions), by=by,
            total_days=run["facts"].get("total_days"), run=run["run_no"],
            late=day < self.today,  # confirmed the day after, because the evening was not finished
            not_synced=[t["id"] for t in run["facts"]["teams"] if t["sync"] == "none"],  # the plan was made without these teams' data
            teams=[dict(id=t["id"], target=t["target"], parts=t["parts"], tell=t["tell"], next=t["next"]) for t in teams]))
        self._hand_over(day + 1)
        again = f" It replaces version {version - 1}." if version > 1 else ""
        notices = [dict(to_kind="facility", to_id="", body=dict(
            title=f"The plan for Day {day + 1} is confirmed (version {version})",
            lines=[f"{len(teams)} teams, {check['total']} children in all. Prepared by the district supervisor.{again}"
                   + (f" Confirmed on Day {day + 1}, from the figures of Day {day}." if day < self.today else ""),
                   f"{len(decisions)} of {len(recs)} risks have a decision.",
                   *[f"Added by the district supervisor, for {r['place']}: {r['what']}" for r in recs if r["rule_id"] == "own"]]))]
        notices += [dict(to_kind="team", to_id=t["id"], body=dict(
            title=f"{t['name']}: your plan for Day {day + 1} (version {version})", lines=t["next"], target=t["target"])) for t in teams]
        self.store.add_notices(day, version, notices)
        return self.view(day)

    def day0(self, published=False):
        """The preparation as the plan for Day 1, in the shape of a day, so the team plans page can show and confirm it."""
        p = self.plan()
        versions = self.store.versions(0)
        last = versions[-1] if versions else None
        return dict(
            day=0, today=self.today, prep=True, editable=self.today <= 1 and not published, role="viewer" if published else "planner",
            campaign=p["campaign"], total_days=p["days"], recommendations=[], open=0, not_ready=p["not_ready"], uncertain=p["uncertain"],
            plan=dict(teams=_day0_teams(p), confirmed=bool(last), waiting=published and not last,
                      versions=[dict(version=v["version"], at=v["at"], total=v["total"]) for v in versions],
                      published=dict(version=last["version"], at=last["at"], total=last["total"], not_synced=[]) if last else None))

    def confirm_day0(self, by=""):
        """Confirm the plan of the preparation as the plan for Day 1. It can be done on the morning of Day 1 as well:
        nobody may have opened the preparation before."""
        if self.today > 1:
            raise Refused("Day 1 is over. The plan for today is made from the day before.", 409)
        teams = self.day0()["plan"]["teams"]
        total = sum(t["target"] for t in teams)
        version = self.store.add_version(0, dict(
            total=total, warnings=[], changes=dict(adjust={}, moves=[]), decisions={}, by=by, total_days=len(list(self.known_days())), run=0,
            late=False, not_synced=[], teams=[dict(id=t["id"], target=t["target"], parts=[], tell=[], next=t["next"]) for t in teams]))
        self._hand_over(1)
        again = f" It replaces version {version - 1}." if version > 1 else ""
        notices = [dict(to_kind="facility", to_id="", body=dict(
            title=f"The plan for Day 1 is confirmed (version {version})",
            lines=[f"{len(teams)} teams, {total} children in all. Taken from the Day 0 preparation by the district supervisor.{again}"]))]
        notices += [dict(to_kind="team", to_id=t["id"], body=dict(
            title=f"{t['name']}: your plan for Day 1 (version {version})", lines=t["next"], target=t["target"])) for t in teams]
        self.store.add_notices(0, version, notices)
        return self.day0()

    def notices(self, day, to=None):
        """The notices of a day, newest first. `to` narrows them: 'facility', 'team' or 'team:<id>'."""
        found = self.store.notices(self._day(day))
        kind, _, one = (to or "").partition(":")
        if kind:
            found = [n for n in found if n["to_kind"] == kind and (not one or n["to_id"] == one)]
        return dict(notices=found, unseen=sum(1 for n in found if not n["seen"]))

    def notices_seen(self, day, to="facility"):
        kind, _, one = (to or "facility").partition(":")
        if kind not in ("facility", "team"):
            raise Refused("'to' is 'facility' or 'team:<id>'.", 400)
        self.store.mark_notices_seen(self._day(day), kind, one or None)
        return self.notices(day, to)


def _day0_teams(p):
    """Each team's Day 1 from the preparation: the suggested target, the work moved for an open point, and what to settle first."""
    out = []
    for t in p["teams"]:
        lines = [f"Reach {t['suggested']} children: {t['per_day']} planned for each day."]
        for m in t["moves"]:
            lines.append(f"{m['n']} of your children go to {m['name']} on Day 1." if "to" in m else f"Take {m['n']} children from {m['name']} on Day 1.")
        lines += [pt["do"] for pt in t["points"]]
        out.append(dict(id=t["id"], name=t["name"], target=t["suggested"], capacity=t["capacity"], planned=t["per_day"], done=0, sync="plan",
                        parts=[], tell=[], next=lines, state=t["state"]))
    return out


def _sent(notices, version):
    """How many notices the latest confirmed version sent, and how many of them were read."""
    mine = [n for n in notices if n["version"] == version]
    return dict(facility=sum(1 for n in mine if n["to_kind"] == "facility"), teams=sum(1 for n in mine if n["to_kind"] == "team"),
                read=sum(1 for n in mine if n["seen"]))


def _follow_up(rec, decision, run_no):
    """For an action with a check time: waiting until a later run, then 'no reply' if that run still raises the risk."""
    if not decision or decision["action"] >= len(rec["actions"]):
        return None
    action = rec["actions"][decision["action"]]
    if not action.get("check_by"):
        return None
    if decision["run_no"] >= run_no:
        return dict(status="waiting", check_by=action["check_by"])
    nxt = decision["action"] + 1
    more = nxt < len(rec["actions"])
    return dict(status="no_reply", check_by=action["check_by"], next_action=nxt if more else None,
                next_label=rec["actions"][nxt]["label"] if more else None,
                text=f"'{action['label']}' did not clear this: the next run still raises it.")


def _lifecycle(rec):
    """One state for a risk the latest run raises: open, decided, waiting or came back.

    Came back covers both ways a risk returns: an action that got no reply, and an undecided risk
    that an earlier day already raised. A risk the latest run no longer raises is in the view's 'resolved'.
    """
    follow_up = rec["follow_up"]
    if follow_up and follow_up["status"] == "no_reply":
        return "came_back"
    if follow_up:
        return "waiting"
    if rec["decision"]:
        return "decided"
    return "came_back" if rec["history"]["tag"] == "came_back" else "open"


def _moved(last, teams):
    """The teams whose target is no longer what the confirmed version gave them."""
    was = {t["id"]: t["target"] for t in last.get("teams", [])}
    return [dict(id=t["id"], name=t["name"], was=was[t["id"]], now=t["target"]) for t in teams if t["id"] in was and was[t["id"]] != t["target"]]


def _as_sent(last, teams):
    """The plan as the teams have it: the one who only reads the confirmed plan sees the version that was sent."""
    sent = {t["id"]: t for t in last.get("teams", [])}
    return [dict(t, **{k: sent[t["id"]][k] for k in ("target", "parts", "tell", "next") if k in sent[t["id"]]}) if t["id"] in sent else t for t in teams]


def _acts(decisions):
    return {k: v["action"] for k, v in sorted(decisions.items())}
