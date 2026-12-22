"""Small numbers in partner files. Counts of people, visits and events from 1 to 9 read "Under 10", in the share service's words.
Hiding one number is not enough: a reader can take the others from a total. So the whole document is written as sums (a table and
its total, a day and its week, records = treated + not treated), and for each hidden count the narrowest range a reader could work
out is computed. While that range is too narrow, the next smallest number in one of its sums is hidden too.
It covers one document. Two files with different filters can still be compared: see README."""
import ast, json, time
from datetime import datetime, timedelta

from . import policy
from .fmt import resolve_time
from .silent import SILENT

UNDER, FEW, HELD = "Under 10", "Too few to show", "Not shown"
WORDS = (UNDER, FEW, HELD)
MARK = "~"


def hidden(v):
    return isinstance(v, str) and v in WORDS


class Rules:
    def __init__(self, defs, cfg):
        self.c = cfg["small_counts"]
        self.m = defs
        self.known_people = {}

    def count(self, k):
        """A count that adds up. Distinct counts are counts too, but do not add up over groups."""
        return self.m.get(k, {}).get("agg") in ("count", "sum", "count_distinct")

    def adds(self, k):
        return self.m.get(k, {}).get("agg") in ("count", "sum")

    def people(self, k):
        if k not in self.known_people:
            self.known_people[k] = self.count(k) and not policy.matches(self.c["not_people"], k)
        return self.known_people[k]

    def bases(self, k, seen=()):
        """The plain counts a measure is made of, and those it divides by."""
        m = self.m.get(k) or {}
        if k in self.c["average_parts"]:
            a, b = self.c["average_parts"][k]
            return {a, b}, {b}
        if not m.get("derived") or k in seen:
            return {k}, set()
        t = ast.parse(m["derived"], mode="eval")
        over = {n.id for d in ast.walk(t) if isinstance(d, ast.BinOp) and isinstance(d.op, ast.Div) for n in ast.walk(d.right) if isinstance(n, ast.Name)}
        base, div = set(), set()
        for n in {n.id for n in ast.walk(t) if isinstance(n, ast.Name)}:
            b, d = self.bases(n, (*seen, k))
            base |= b; div |= d | (b if n in over else set())
        return base, div

    def linear(self, k):
        """a - b or a + b as {a: 1, b: -1}; None for anything that divides."""
        def go(n, s):
            if isinstance(n, ast.Name):
                return {n.id: s} if self.count(n.id) else None
            if isinstance(n, ast.BinOp) and isinstance(n.op, (ast.Add, ast.Sub)):
                a, b = go(n.left, s), go(n.right, s if isinstance(n.op, ast.Add) else -s)
                return None if a is None or b is None or set(a) & set(b) else {**a, **b}
            return None
        d = (self.m.get(k) or {}).get("derived")
        return go(ast.parse(d, mode="eval").body, 1) if d else None

    def helpers(self, q):
        """Counts behind the rates of a question, asked for so the rule can be applied. They are dropped again afterwards."""
        ms = [m for m in [q.get("measure"), *(q.get("measures") or [])] if m]
        need = []
        for m in ms:
            if not self.count(m):
                need += [b for b in sorted(self.bases(m)[0]) if self.count(b) and b not in ms and b not in need]
            need += [t for b in sorted(self.bases(m)[0]) if (t := self.kept_back(b)) and t not in ms and t not in need]
        # A count of facilities with a target is nearly always the whole count: that one is needed too, to see where they are the same.
        need += [t for b in [*ms, *need] if (t := self.twin(b)) and self.count(t) and t not in ms and t not in need]
        return list(dict.fromkeys(need))

    def twin(self, k):
        """The whole count behind a count that leaves out facilities with no target."""
        tail = "_in_coverage"
        if tail not in k:
            return None
        return self.c["twins"].get(k, k.replace(tail, ""))

    def kept_back(self, k):
        """The whole count behind a count this person may not be given at all: the data service keeps the parts of coverage from partners."""
        t = None if k in self.m else self.twin(k)
        return t if t and self.count(t) else None


def day(s):
    return datetime.fromisoformat(str(s).replace("Z", "")).replace(tzinfo=None)


def bucket(start, grain, span):
    a = day(start)
    if grain == "month":
        b = (a.replace(day=1) + timedelta(days=32)).replace(day=1)
    elif grain in ("quarter", "year"):
        b = a.replace(day=1)
        for _ in range(3 if grain == "quarter" else 12):
            b = (b + timedelta(days=32)).replace(day=1)
    else:
        b = a + {"hour": timedelta(hours=1), "week": timedelta(days=7)}.get(grain, timedelta(days=1))
    if span:
        a, b = max(a, day(span[0])), min(b, day(span[1]))
    return a.isoformat(), b.isoformat()


class Sums:
    """Every count in the document, once each however often it is shown, and the sums that tie them together."""

    def __init__(self, rules):
        self.r, self.val, self.public, self.eq, self.held, self.known = rules, {}, set(), [], set(), set()

    def key(self, m, where, span):
        """Two ways of asking for one number get one name: visits with result Absent are the measure Absent."""
        c = self.r.c
        m = c["same"].get(m, m)
        for dim, table in c["same_by"].items():
            hit = next((f for f in where if f[0] == f"{dim}"), None)
            if m == table["of"] and hit:
                other = table["is" if hit[1] == "eq" else "is_not" if hit[1] == "neq" else "none"].get(str(hit[2])) if hit[1] in ("eq", "neq") else None
                if other:
                    m, where = other, [f for f in where if f is not hit]
        return m, frozenset(map(tuple, where)), span

    def put(self, k, v, public=True):
        if isinstance(v, (int, float)):
            self.val[k] = v
        if public:
            self.public.add(k)
        return k

    def add(self, terms):
        """{key: factor}, summing to 0."""
        if len(terms) > 1:
            self.eq.append(terms)

    def outside(self, total, cells):
        """The total of a whole table counts as known even when this file leaves it out: other reports print it."""
        if total not in self.val:
            self.val[total] = sum(self.val.get(k, 0) for k in cells)
        self.known.add(total)

    def finish(self):
        """Sums that hold between numbers from different sections."""
        ks = {k for k in set(self.val) | {k for e in self.eq for k in e} if not k[0].startswith(MARK)}
        places = {(w, s) for _, w, s in ks}
        r = self.r
        rules = [{k: 1, **{a: -f for a, f in l.items()}} for k in r.m if (l := r.linear(k))]
        rules += [{x[0]: 1, **{a: -1 for a in x[1:]}} for x in r.c["sums"]]
        for w, s in places:
            for rule in rules:
                if sum((m, w, s) in ks for m in rule) > 1:
                    self.add({(m, w, s): f for m, f in rule.items()})
        for m, w, s in ks:
            for f in w:
                rest = w - {f}
                if f[1] == "neq":
                    self.add({(m, rest, s): 1, (m, w, s): -1, (m, rest | {(f[0], "eq", f[2])}, s): -1})
                elif f[1] == "in":
                    self.add({(m, w, s): 1, **{(m, rest | {(f[0], "eq", v)}, s): -1 for v in json.loads(f[2])}})
            if s and s[0] != "?":  # days inside a longer stretch
                inside = sorted(x for mm, ww, x in ks if mm == m and ww == w and x and x[0] != "?" and x != s and s[0] <= x[0] and x[1] <= s[1])
                at, run = s[0], []
                for x in inside:
                    if x[0] >= at:
                        run.append(x); at = x[1]
                if run and r.adds(m):
                    self.add({(m, w, s): 1, **{(m, w, x): -1 for x in run}, (MARK + "rest", w, (m, s)): -1})

    def lower(self, k):
        return 10 if self.r.people(k[0]) and self.val.get(k, 0) >= 10 and k in self.public else 0

    def open(self, k):
        """Not on show anywhere, so a reader has to work it out."""
        return k in self.held or not (k in self.public or k in self.known)

    def bound(self, k):
        if k in self.small:
            return 1, 9
        return (None, None) if (self.r.m.get(k[0]) or {}).get("derived") else (self.lower(k), None)

    def alone(self, k, e):
        """How far one sum, by itself, pins a hidden count down: the width of what is left."""
        lo, hi = 0.0, 0.0  # of k's factor times k
        for t, f in e.items():
            if t == k:
                continue
            a, b = self.bound(t) if self.open(t) else (self.val.get(t, 0),) * 2
            ends = [None if x is None else -f * x for x in ((a, b) if -f > 0 else (b, a))]
            lo = None if lo is None or ends[0] is None else lo + ends[0]
            hi = None if hi is None or ends[1] is None else hi + ends[1]
        if e[k] < 0:
            lo, hi = (None if hi is None else -hi), (None if lo is None else -lo)
        return min(9, 9 if hi is None else hi) - max(1, 1 if lo is None else lo)

    def width(self, target):
        """The width of the range a reader can work out for a hidden count from every sum in the document. Each solution found is one
        set of numbers that fits everything on show, so it also widens what is known to be possible for the other hidden counts."""
        import numpy as np
        from scipy.optimize import linprog
        from scipy.sparse import csr_matrix
        index, todo, b, used, at, lines = {target: 0}, [target], [], set(), ([], [], []), []
        self.binding = []
        while todo:
            k = todo.pop()
            for i in self.at.get(k, ()):
                if i in used:
                    continue
                used.add(i); lines.append(i)
                known = 0
                for t, f in self.eq[i].items():
                    if self.open(t):
                        if t not in index:
                            index[t] = len(index); todo.append(t)
                        at[0].append(f); at[1].append(len(b)); at[2].append(index[t])
                    else:
                        known += f * self.val.get(t, 0)
                b.append(-known)
        if not b:
            return 8
        n = len(index)
        A = csr_matrix((at[0], (at[1], at[2])), shape=(len(b), n))
        bounds = [self.bound(k) for k in index]
        mine = [(k, j) for k, j in index.items() if k in self.small]
        turn = np.zeros(n)
        first = target not in self.tried  # the broad goals are tried once for each connected group
        self.tried.update(index)
        goals = []
        if first and len(mine) > 3:
            rnd = np.random.default_rng(1)
            for _ in range(4):
                c = np.zeros(n); c[[j for _, j in mine]] = rnd.uniform(0.5, 1.5, len(mine)) * rnd.choice([-1, 1], len(mine)); goals += [c, -c]
        for sign in (1, -1):
            c = turn.copy(); c[0] = sign; goals.append(c)
        for c in goals:
            r = linprog(c, A_eq=A, b_eq=b, bounds=bounds, method="highs")
            if not r.success:
                return 0  # the sums don't agree with each other, so nothing can be promised: hide more
            for k, j in mine:
                lo, hi = self.fits.get(k, (self.val[k],) * 2)
                self.fits[k] = min(lo, r.x[j]), max(hi, r.x[j])
            lo, hi = self.fits[target]
            if hi - lo >= self.wide:
                break
            if c[0] and not c[1:].any():  # the sums this answer rests on: only hiding something in one of them can help
                self.binding += [lines[j] for j in np.flatnonzero(np.abs(r.eqlin.marginals) > 1e-7)]
        return hi - lo

    def choose(self, around):
        """The next smallest number to hide, keeping targets and the headline (the number with the fewest conditions) if possible."""
        can = [t for t in around if (t in self.public or t in self.known) and t not in self.held and self.val.get(t)]
        if not can:
            return None
        size = lambda t: len(t[1]) + bool(t[2])
        broad, one_row = min(map(size, around)), len({t[1:] for t in around}) == 1
        return min(can, key=lambda t: (t in self.known, not self.r.people(t[0]) and not self.r.linear(t[0]), not one_row and size(t) == broad, abs(self.val[t]), str(t)))

    def solve(self, stop=None):
        self.finish()
        # A sum that is not true in this data (records with two results, say) tells a reader nothing.
        self.eq = [e for e in self.eq if not all(k in self.val for k in e) or abs(sum(f * self.val[k] for k, f in e.items())) < 0.5]
        self.at, self.fits, self.tried = {}, {}, set()
        for i, e in enumerate(self.eq):
            for k in e:
                self.at.setdefault(k, []).append(i)
        self.known -= {k for k in self.known if self.r.people(k[0]) and 1 <= self.val[k] <= 9}
        self.small = {k for k in self.public if self.r.people(k[0]) and 1 <= self.val.get(k, 0) <= 9}
        self.held = set(self.small)
        self.wide = self.r.c["least_range"] - 1e-6
        order = sorted(self.small, key=lambda k: (self.val[k], str(k[0]), sorted(map(str, k[1])), str(k[2])))
        # First each sum by itself, which settles most; then all sums together, which is what a careful reader would try.
        for together in (False, True):
            for k in order:
                while True:
                    if stop and time.monotonic() > stop:
                        # Out of time: hide every count that shares a sum with a hidden one rather than leave one unchecked.
                        grow = True
                        while grow:
                            more = {t for e in self.eq if any(x in self.held for x in e) for t in e if t in self.public and self.r.people(t[0])} - self.held
                            self.held |= more; grow = bool(more)
                        return self
                    tight = min(((w, i) for i in self.at.get(k, ()) if (w := self.alone(k, self.eq[i])) < self.wide), default=None)
                    pick = self.choose(self.eq[tight[1]]) if tight else None
                    if not tight:
                        if not together or (f := self.fits.get(k)) and f[1] - f[0] >= self.wide or self.width(k) >= self.wide:
                            break
                        if self.binding:
                            pick = self.choose({t for i in self.binding for t in self.eq[i]})
                    near, seen = [k], {k}
                    while near and pick is None:
                        around = {t for x in near for i in self.at.get(x, ()) for t in self.eq[i]}
                        pick = self.choose(around)
                        near = [t for t in around if t not in seen and self.open(t)]
                        seen |= set(near)
                    if pick is None:
                        break  # nothing is left that could give it away
                    self.held.add(pick)
        return self


def places(q, now):
    """The conditions of a question, in one spelling."""
    out = []
    for f in q.get("filters") or []:
        v, op = f.get("value"), f.get("op", "eq")
        if op == "in" and isinstance(v, list) and len(v) == 1:
            op, v = "eq", v[0]
        out.append((f["dimension"], op, json.dumps(v) if isinstance(v, (list, dict)) else str(v)))
    t = resolve_time(q["time"], now) if q.get("time") else None
    return list(dict.fromkeys(out)), (tuple(x.replace(tzinfo=None).isoformat() for x in t) if t else ("?", json.dumps(q["time"], sort_keys=True)) if q.get("time") else None)


def protect(secs, rules, now):
    """Replaces small counts, what they would show, and what would give them away. Returns whether anything was hidden."""
    S = Sums(rules)
    plan, pairs = [], []
    for sec in secs:
        q, cols, rows = sec["query"], sec["columns"], sec["rows"]
        if q.get("kind") not in ("value", "breakdown", "series") or not rows:
            continue
        where, span = places(q, now)
        ks = [c["key"] for c in cols]
        n = ks.index("_n") if "_n" in ks else None
        gi = 0 if q["kind"] != "value" else None
        bi = ks.index(q["by"]) if q.get("by") in ks else None
        whole = not sec.get("maybe_more") and not sec.get("cut")
        lines = []
        for r in rows:
            w, s = list(where), span
            if q["kind"] == "breakdown":
                w.append((q["dimension"], "eq", str(r[0])))
            elif q["kind"] == "series":
                s = bucket(r[0], q.get("grain", "day"), span if span and span[0] != "?" else None) if r[0] else ("?", "")
            if bi is not None:
                w.append((q["by"], "eq", str(r[bi])))
            lines.append((w, s))
        sec["_rates"] = []
        for k in ks:
            t = rules.twin(k)
            if t in ks and rules.count(k) and rules.count(t):
                # Where no facility lacks a target the two are one number, so a rate made from the one gives the other away.
                for r, (w, s) in zip(rows, lines):
                    if isinstance(r[ks.index(k)], (int, float)) and r[ks.index(k)] == r[ks.index(t)]:
                        pairs.append((S.key(k, w, s), S.key(t, w, s)))
                        S.add({pairs[-1][0]: 1, pairs[-1][1]: -1})
        for i, c in enumerate(cols):
            k = c["key"]
            if k in rules.m and rules.count(k) or k == "previous" and rules.count(q["measure"]):
                m = q["measure"] if k == "previous" else k
                cells = []
                for r, (w, s) in zip(rows, lines):
                    if k == "previous":
                        a, b = (day(s[0]), day(s[1])) if s and s[0] != "?" else (None, None)
                        s = ((a - (b - a)).isoformat(), a.isoformat()) if a else ("?", "before", str(s))
                    cells.append(S.put(S.key(m, w, s), r[i], not c.get("helper")))
                plan.append((sec, i, cells))
                if k != "previous" and rules.adds(m) and gi is not None:
                    total = S.key(m, where, span)
                    rest = {} if whole else {(MARK + "rest", frozenset(where), (m, span, sec["id"], id(sec))): -1}
                    S.add({total: 1, **dict.fromkeys(cells, -1), **rest} if total not in cells else {})
                    if whole:
                        S.outside(total, set(cells))
                    if bi is not None:
                        for part in {str(r[0]) for r in rows}:
                            at = [x for x, r in zip(cells, rows) if str(r[0]) == part]
                            j = next(j for j, r in enumerate(rows) if str(r[0]) == part)
                            up = S.key(m, [f for f in lines[j][0] if f[0] != q["by"] or f in where], lines[j][1])
                            if up not in at:
                                S.add({up: 1, **dict.fromkeys(at, -1)})
                                S.outside(up, set(at))
                        for part in {str(r[bi]) for r in rows}:
                            at = [x for x, r in zip(cells, rows) if str(r[bi]) == part]
                            up = S.key(m, where + [(q["by"], "eq", part)], span)
                            if up not in at:
                                S.add({up: 1, **dict.fromkeys(at, -1), **{(a, b, (*c, part)): f for (a, b, c), f in rest.items()}})
                                if whole:
                                    S.outside(up, set(at))
            elif k in rules.m:
                base, over = rules.bases(k)
                need = []
                for r, (w, s) in zip(rows, lines):
                    parts, few = [], False
                    for b in sorted(base):
                        t = rules.kept_back(b)
                        if t and t in ks:
                            # The data service gave this share, but not the count on top. Share times target gives that count away, and the whole
                            # count minus it is what the places without a target did, perhaps a single one. So either the two are the same, or the
                            # data service kept the whole count back too (its test: platform/access/data-service/pairs.mjs). Else it stays hidden.
                            v, down = r[ks.index(t)], [r[ks.index(x)] if x in ks else None for x in over]
                            num = lambda x: isinstance(x, (int, float)) and not isinstance(x, bool)
                            if len(down) == 1 and num(v) and num(down[0]) and num(r[i]) and abs(r[i] * down[0] - v) < 0.01:
                                parts.append(S.put(S.key(t, w, s), v))
                            elif len(down) == 1 and v is None and num(down[0]) and num(r[i]) and down[0] >= 10 and not 0 < r[i] * down[0] < 9.5:
                                pass
                            else:
                                few = True
                        elif b in ks and rules.count(b):
                            v = r[ks.index(b)]
                            parts.append(S.put(S.key(b, w, s), v))  # a rate beside its target gives its count away, so that count is on show
                            few |= b in over and isinstance(v, (int, float)) and v < 10
                        elif rules.m.get(b, {}).get("agg") in ("avg", "median", "min", "max", "p90", "p95", "p99"):
                            if policy.matches(rules.c["not_people_rows"], rules.m[b].get("entity")):
                                continue
                            size = r[n] if n is not None and isinstance(r[n], (int, float)) else 0
                            few |= size < 10
                            if rules.m[b].get("format") == "percent" and isinstance(r[i], (int, float)):
                                few |= 1 <= round(r[i] * size) <= 9
                        else:
                            few = True  # its parts could not be read, so nobody can say it is safe
                    need.append((parts, few))
                sec["_rates"].append((i, need))
            elif k == "change":
                sec["_change"] = i
    S.solve(time.monotonic() + rules.c["seconds"])
    while more := {x for p in pairs if S.held & set(p) for x in p} - S.held:
        S.held |= more  # one number under two names is hidden under both
    any_hidden = False
    for sec, i, cells in plan:
        for r, k in zip(sec["rows"], cells):
            if k in S.held and isinstance(r[i], (int, float)):
                r[i] = UNDER if k in S.small else HELD
                any_hidden = True
    for sec in secs:
        cols, q = sec["columns"], sec["query"]
        for i, need in sec.pop("_rates", []):
            for r, (parts, few) in zip(sec["rows"], need):
                if r[i] not in (None, SILENT) and (few or any(p in S.held for p in parts)):
                    r[i] = FEW
                    any_hidden = True
        ci = sec.pop("_change", None)
        if ci is not None:
            at = [i for i, c in enumerate(cols) if c["key"] in (q["measure"], "previous")]
            for r in sec["rows"]:
                if any(hidden(r[i]) for i in at):
                    r[ci] = FEW
        keep = [i for i, c in enumerate(cols) if not c.get("helper")]
        if len(keep) < len(cols):
            sec["columns"] = cols = [cols[i] for i in keep]
            sec["rows"] = [[r[i] for i in keep] for r in sec["rows"]]
        si = next((i for i, c in enumerate(cols) if c["key"] == "share"), None)
        if si is not None and any(hidden(v) for r in sec["rows"] for v in r):
            for r in sec["rows"]:
                r[si] = FEW  # one share gives the total away
        if q.get("kind") == "breakdown":
            mi = next((i for i, c in enumerate(cols) if c["key"] == q["measure"]), None)
            if mi is not None and any(hidden(r[mi]) for r in sec["rows"]):
                # A hidden number between two others in a sorted list is as good as shown, so those rows go last, by name.
                sec["rows"] = [r for r in sec["rows"] if not hidden(r[mi])] + sorted((r for r in sec["rows"] if hidden(r[mi])), key=lambda r: [str(x) for x, c in zip(r, cols) if c["kind"] == "dim"])
        sec["small"] = any(hidden(v) for r in sec["rows"] for v in r)
    return any_hidden, S
