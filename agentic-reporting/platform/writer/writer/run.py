"""One run, from brief to approved pages. Every step's input and output is kept on disk, so a person can see why the document
says what it says. The runner decides nothing itself: it calls the steps, records them, and won't let an unchecked page out."""
import json, os, secrets, shutil, threading, time
from datetime import datetime, timezone
from pathlib import Path

from . import dashboard
from .checkers import check
from .checkers.run import sentences_of
from .checkers.sentences import link
from .data import LensSource, Unavailable, Withheld
from .find import find
from .fix import lay_out
from .gather import gather
from .look import opinion, png
from .outline import outline
from .phrases import nothing_yet
from .person import Person, demo
from .provider import ModelProblem
from .reword import put
from .types import Brief, Draft, Failure, FactBook, Finding, Sentence
from .words import clean, fill, refs, show
from .write import write

ROOT = Path(__file__).resolve().parent.parent
RUNS = Path(os.environ.get("WRITER_RUNS", ROOT / "runs"))
KEEP = int(os.environ.get("WRITER_KEEP", "0"))       # 0: nothing is ever deleted. Only the evaluation, in its own folders, sets a number
STEPS = ("gather", "find", "outline", "write", "check", "lay out")
# From platform/access/policy.yaml: share_with_partners, and share_by_message for our own people. The role is simulated here.
APPROVE = {"partner": {"national", "state"}, "internal": {"national", "state", "district", "analyst"}}
ROLES = {"national", "state", "district", "supervisor", "partner", "analyst"}


class NotAllowed(Exception):
    pass


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def dump(x):
    return x.model_dump() if hasattr(x, "model_dump") else [dump(i) for i in x] if isinstance(x, (list, tuple)) else x


class Run:
    def __init__(self, id):
        if not (id.isalnum() and len(id) == 12):
            raise KeyError(id)
        self.id, self.dir = id, RUNS / id
        if not (self.dir / "run.json").exists():
            raise KeyError(id)
        self.meta = json.loads((self.dir / "run.json").read_text())

    # -- keeping ------------------------------------------------------------------------------------------------
    @classmethod
    def create(cls, brief: Brief, reader=None, author=None, model=False, now_="2026-09-01T00:00:00Z"):
        reader = reader or demo("partner" if brief.audience == "partner" else "national")
        author = author or reader
        id = secrets.token_hex(6)
        d = RUNS / id
        (d / "steps").mkdir(parents=True)
        (d / "run.json").write_text(json.dumps({"id": id, "created": now(), "role": author.role, "author": author.saved(), "reader": reader.saved(), "brief": brief.model_dump(), "model": bool(model), "now": now_, "state": "waiting", "version": 0, "edits": {}, "approved": None, "history": []}))
        prune()
        return cls(id)

    def save(self, **k):
        self.meta.update(k)
        t = self.dir / "run.json.new"
        t.write_text(json.dumps(self.meta, ensure_ascii=False))
        t.replace(self.dir / "run.json")

    def event(self, kind, **k):
        with open(self.dir / "events.jsonl", "a") as f:
            f.write(json.dumps({"at": now(), "event": kind, **k}, ensure_ascii=False) + "\n")

    def events(self):
        p = self.dir / "events.jsonl"
        return [json.loads(x) for x in p.read_text().splitlines()] if p.exists() else []

    def keep(self, name, x):
        t = self.dir / f"{name}.json.new"            # a page that reads while this is written gets the old file or the new one, never half
        t.write_text(json.dumps(dump(x), ensure_ascii=False))
        t.replace(self.dir / f"{name}.json")

    def load(self, name, default=None):
        p = self.dir / f"{name}.json"
        return json.loads(p.read_text()) if p.exists() else default

    def step(self, name, fn, note):
        n = STEPS.index(name) + 1
        self.event("step", step=name, state="started")
        t = time.time()
        out = fn()
        s = round(time.time() - t, 2)
        text = note(out)
        self.keep(f"steps/{n:02d}-{name.replace(' ', '-')}", {"step": name, "seconds": s, "result": text, "version": self.meta["version"] + 1, "at": now()})
        self.event("step", step=name, state="done", seconds=s, result=text)
        return out

    @property
    def brief(self):
        return Brief(**self.meta["brief"])

    @property
    def reader(self):
        """The person the document is for. Every figure is asked for as them, and asked again as them by the checker."""
        x = self.meta.get("reader")
        return Person(**{**x, "areas": tuple(x["areas"])}) if x else demo("national")

    def source(self, asker=None):
        who = self.reader
        if asker and asker.username == who.username:
            who = asker                                 # with their own sign-in, if they have one
        elif asker and asker.token:
            raise NotAllowed("Someone who is signed in can only ask for figures as themselves, so the reader has to start this one.")
        return LensSource(who, now=self.meta["now"])

    @property
    def book(self):
        return FactBook(**(self.load("facts") or {}))        # a run stopped before gathering has none

    @property
    def findings(self):
        return [Finding(**f) for f in self.load("findings", [])]

    @property
    def draft(self):
        return Draft(**self.load("draft"))

    @staticmethod
    def rights(source):
        """Whose rights the questions go out with, read from what sends them. Kept with the run, without a token or a name."""
        p = getattr(source, "person", None)
        if p is None:
            return {"role": None, "username": None, "by": "test rows, no data service"}
        return {"role": p.role, "username": p.username, "areas": list(p.areas), "tenant": p.tenant, "by": "sign-in" if p.token else "demo role", "service": getattr(source, "base", None), "at": now()}

    # -- the steps ----------------------------------------------------------------------------------------------
    def go(self, source=None, model=None, fresh=True):
        """All steps. With fresh=False the figures already gathered are used again (a finding was pinned, a sentence changed)."""
        self.save(state="working", approved=None, problem=None)
        (self.dir / "offers.json").unlink(missing_ok=True)       # they were about the old text
        source = source or self.source()
        if self.brief.audience == "partner" and self.reader.role != "partner":
            self.fail("A partner version is made for a partner, with only the figures that partner may see.")
            return self
        asked = self.rights(source)
        if self.brief.audience == "partner" and asked["role"] and (asked["role"], asked["username"]) != ("partner", self.reader.username):
            self.fail("A partner version is made for a partner, with only the figures that partner may see.")
            return self
        try:
            b = self.brief
            if fresh or not (self.dir / "facts.json").exists():
                self.save(asked_as=asked)
                book = self.step("gather", lambda: gather(b, source), lambda k: f"{len(k.facts)} figures from {len(k.queries)} questions. {len(k.problems)} remarks about the data.")
            else:
                book = self.book
            if none := next((p for p in book.problems if p.kind == "no_data"), None):
                return self.nothing(book, none.detail)
            self.save(notice=None)
            found = self.step("find", lambda: find(b, book), lambda f: f"{len(f)} findings, {sum(x.tone in ('bad', 'warn') for x in f)} that need attention.")
            self.keep("facts", book)
            self.keep("findings", found)
            plan = self.step("outline", lambda: outline(b, book, found), lambda d: f"{len(d.blocks)} parts.")
            log = {}
            def words():
                d, l = write(b, book, found, plan, model if self.meta["model"] else None)
                log.update(l)
                return d
            d = self.step("write", words, lambda d: f"{sum(1 for _ in sentences_of(d))} sentences, by {log.get('writer', 'rules')}." + (f" {log['why']}" if log.get("why") else ""))
            if self.meta["model"] and model is None:
                log["why"] = "No model is switched on here, so the rules wrote the text."
            self.keep("writing", log)
            self.finish(b, book, found, self.edited(d, book), source)
            if self.meta["model"] and model and log.get("writer") != "rules":
                try:
                    from PIL import Image
                    ims = [Image.open(p) for p in self.pages()]
                    seen, use = opinion(ims, model, b.design)
                    self.keep("opinion", {"remarks": seen, "use": use, "model": use["model"]})
                    self.event("opinion", result=f"{len(seen)} remarks on the pages, from a model. Advice only.")
                except ModelProblem as x:
                    self.keep("opinion", {"remarks": [], "problem": f"{x.kind}: {x}"})
            else:
                (self.dir / "opinion.json").unlink(missing_ok=True)
        except Withheld as x:
            self.fail(str(x))
        except Unavailable as x:
            self.fail(f"The figures could not be read: {x}. Try again in a minute.")
        except Exception as x:              # shown to the person, and in full in the service's log
            self.fail(f"The run stopped on a mistake in the writer ({type(x).__name__}).")
            raise
        return self

    def nothing(self, book, which):
        """No records, so no document: whatever an earlier version of this run held goes too. A model is never asked."""
        head, last = nothing_yet(self.brief, book.data_up_to, which, book.asked_for)
        for p in [*self.dir.glob("page-*.png"), *(self.dir / f"{n}.json" for n in ("draft", "findings", "report", "layout", "writing", "opinion", "proposal")), self.dir / "document.pdf"]:
            p.unlink(missing_ok=True)
        self.keep("facts", book)
        self.save(state="no records", title=head, notice={"title": head, "last": last, "last_day": book.data_up_to}, pages=0, finished=now(), approved=None)
        self.event("finished", version=self.meta["version"], state="no records", pages=0)
        return self

    def fail(self, why):
        self.save(state="stopped", problem=why)
        self.event("stopped", why=why)

    def edited(self, d, book):
        """A person's sentences go back in where the sentence still exists."""
        gone, have = [], {s.id for s in sentences_of(d)}
        for id, e in self.meta["edits"].items():
            if id in have:
                self.replace(d, id, e["text"])
            else:
                gone.append(e["shown"])
        if gone:
            self.event("edit lost", texts=gone, why="The sentence is no longer in the document, because the brief or the findings changed.")
            self.save(edits={k: v for k, v in self.meta["edits"].items() if k in have})
        return d

    @staticmethod
    def replace(d, id, text):
        for s in [d.title, *[b.title for b in d.blocks if b.title], *[s for b in d.blocks for s in b.sentences]]:
            if s.id == id:
                s.rules_text, s.text, s.by = s.rules_text or s.text, text, "person"
                if s.kind == "note":
                    s.kind = "claim"
        for b in d.blocks:
            for it in b.items:
                for k, v in it.items():
                    if isinstance(v, dict) and v.get("id") == id:
                        v.update(rules_text=v.get("rules_text") or v["text"], text=text, by="person")

    @staticmethod
    def mark(d, id, on):
        for s in [d.title, *[b.title for b in d.blocks if b.title], *[s for b in d.blocks for s in b.sentences]]:
            if s.id == id:
                s.not_checked = on
        for v in (v for b in d.blocks for it in b.items for v in it.values() if isinstance(v, dict) and v.get("id") == id):
            v["not_checked"] = on

    def finish(self, b, book, found, d, source):
        self.save(checked_as=self.rights(source))       # the figures are asked for again here
        rep = self.step("check", lambda: check(d, book, found, audience=b.audience, source=source), lambda r: "Every check passed." if r.ok else f"{sum(f.severity == 'fail' for f in r.failures)} checks failed.")
        for s in sentences_of(d):
            self.mark(d, s.id, s.id in rep.not_checked)
        self.keep("draft", d)
        out = self.step("lay out", lambda: lay_out(b, book, d, version=self.meta["version"] + 1, checked=rep.checked), lambda o: f"{o['info']['pages']} pages after {len(o['tries'])} tries. " + ("Nothing wrong on them." if not any(p.severity == "fail" for p in o["problems"]) else f"{sum(p.severity == 'fail' for p in o['problems'])} things still wrong."))
        self.store(out, rep)

    def store(self, out, rep, approved=None):
        v = self.meta["version"] + 1
        for p in self.dir.glob("page-*.png"):
            p.unlink()
        (self.dir / "document.pdf").write_bytes(out["pdf"])
        for i, im in enumerate(out["images"], 1):
            (self.dir / f"page-{i}.png").write_bytes(png(im))
        self.keep("layout", {"tries": out["tries"], "used": out["used"], "dropped": sorted({b.id for b in self.draft.blocks} - {b.id for b in out["draft"].blocks}), "problems": dump(out["problems"]), **out["info"]})
        self.keep("report", rep)
        ok = rep.ok and not any(p.severity == "fail" for p in out["problems"])
        self.save(version=v, state="approved" if approved else "ready" if ok else "needs work", approved=approved, pages=out["info"]["pages"], title=fill(self.draft.title.text, self.book, self.brief.language), finished=now())
        self.event("finished", version=v, state=self.meta["state"], pages=out["info"]["pages"])

    def pages(self):
        return sorted(self.dir.glob("page-*.png"), key=lambda p: int(p.stem.split("-")[1]))

    def word(self, asker=None):
        """The same document as a Word file, drawn by the export service for the person it is for."""
        from .word import docx, document
        d = self.draft
        if (used := self.load("layout", {}).get("dropped")):         # a part the page check left out of the PDF stays out here too
            d.blocks = [b for b in d.blocks if b.id not in used]
        x = document(self.brief, self.book, d, checked=self.load("report")["checked"], approved=self.meta["approved"], version=self.meta["version"])
        return docx(x, self.source(asker).headers())

    # -- what a person may do -----------------------------------------------------------------------------------
    def note(self, who, what):
        self.meta["history"].append({"at": now(), "who": clean(who or "someone", 60), "what": what})

    def pin(self, fid, how, who=""):
        if fid not in {f["id"] for f in self.load("findings", [])}:
            raise KeyError(fid)
        b = self.meta["brief"]
        for k in ("pins", "drops"):
            b[k] = [x for x in b[k] if x != fid]
        if how in ("pin", "drop"):
            b[how + "s"].append(fid)
        self.note(who, {"pin": "Pinned", "drop": "Left out", "clear": "Set back"}[how] + f" the finding “{fid}”.")
        self.save(brief=b)

    def edit(self, sid, text, who=""):
        """Text typed by a person. Its numbers are tied to figures; the usual checks then decide."""
        d, book, b = self.draft, self.book, self.brief
        old = next((s for s in sentences_of(d) if s.id == sid), None)
        if old is None:
            raise KeyError(sid)
        text = clean(text, 500)
        if not text:
            raise ValueError("The sentence is empty. Leave out its finding instead.")
        t = text
        # numbers that were in the sentence before keep their meaning
        for i in dict.fromkeys(refs(old.text)):
            v = show(book.facts[i], book, b.language)
            for w in {v, v.replace("\u202f", " "), v.replace("\u202f", "\u00a0")}:
                k = next((m for m in [t.find(w)] if m >= 0 and not (t[m - 1: m].isdigit() or t[m + len(w): m + len(w) + 1].isdigit())), None)
                if k is not None:
                    t = t[:k] + "{{fact:" + i + "}}" + t[k + len(w):]
                    break
        t, left = link(t, book, b.language)
        self.meta["edits"][sid] = {"text": t, "shown": text, "by": clean(who or "someone", 60), "at": now()}
        self.note(who, f"Changed the sentence “{sid}”.")
        self.save(edits=self.meta["edits"])
        return left

    def improve(self, model, who=""):
        """Ask a model for better words, sentence by sentence. The document does not change: a person decides."""
        from .improve import NotSent, offer
        was = self.meta.get("was", self.meta["state"])
        try:
            got, log = offer(self.brief, self.book, self.findings, self.draft, model)
        except NotSent as x:
            got, log = [], {"model": model.name, "calls": [], "rejected": [], "why": f"Nothing was sent: {x}"}
        except Exception as x:
            self.save(state=was)
            raise
        self.keep("offers", {"offers": got, "log": log, "at": now()})
        self.note(who, f"Asked for better wording: {len(got)} offers.")
        self.save(state=was, was=None)
        self.event("finished", version=self.meta["version"], state=was, pages=self.meta.get("pages"))

    def decide(self, take, refuse, who=""):
        """Put the taken offers in as this person's own changes. Returns True if the text changed and has to be checked again."""
        o = self.load("offers") or {"offers": [], "log": {}}
        have = {x["id"]: x for x in o["offers"]}
        if not {*take, *refuse} <= set(have):
            raise KeyError("offer")
        for i in take:
            self.meta["edits"][i] = {"text": have[i]["text"], "shown": fill(have[i]["text"], self.book, self.brief.language), "by": clean(who or "someone", 60), "from": o["log"].get("model"), "at": now()}
        o["offers"] = [x for x in o["offers"] if x["id"] not in {*take, *refuse}]
        self.keep("offers", o)
        self.note(who, f"Took {len(take)} new wordings and refused {len(refuse)}.")
        self.save(edits=self.meta["edits"])
        return bool(take)

    def restore(self, sid, who=""):
        if self.meta["edits"].pop(sid, None) is None:
            raise KeyError(sid)
        self.note(who, f"Set the sentence “{sid}” back.")
        self.save(edits=self.meta["edits"])

    def recheck(self, source=None):
        """After an edit: same figures, same outline, new text. The model isn't asked again."""
        source = source or self.source()
        self.save(state="working", approved=None)
        try:
            d = self.draft
            for s in sentences_of(d):
                if s.by == "person" and s.id not in self.meta["edits"]:
                    self.replace(d, s.id, s.rules_text)
                    for x in [d.title, *[b.title for b in d.blocks if b.title], *[x for b in d.blocks for x in b.sentences]]:
                        if x.id == s.id:
                            x.by = "rules"
                    for b in d.blocks:
                        for it in b.items:
                            for v in it.values():
                                if isinstance(v, dict) and v.get("id") == s.id:
                                    v["by"] = "rules"
            self.finish(self.brief, self.book, self.findings, self.edited(d, self.book), source)
        except Withheld as x:
            self.fail(str(x))
        except Unavailable as x:
            self.fail(f"The figures could not be read again: {x}. Try again in a minute.")
        return self

    def approve(self, who, role):
        """A person says the document may be used. Nothing is sent: that is another tool's work, after this."""
        if self.meta["state"] != "ready":
            raise ValueError({"approved": "This version is already approved.", "no records": "There are no records yet, so there is no document to approve.", "needs work": "Some checks still fail. Put them right first.", "working": "The run is not finished."}.get(self.meta["state"], "There is nothing to approve yet."))
        if role not in APPROVE[self.brief.audience]:
            raise NotAllowed("Only the state or national manager may approve a partner version." if self.brief.audience == "partner" else "This role may not approve reports.")
        who = clean(who, 60)
        if len(who) < 2:
            raise ValueError("Say who approves.")
        a = {"by": who, "role": role, "at": now(), "simulated": True}
        from .types import CheckReport
        # same words, same layout, new footer: drawn and looked at again, because an approved file is a new file
        out = lay_out(self.brief, self.book, self.draft, approved=a, version=self.meta["version"] + 1, checked=self.load("report")["checked"])
        if any(p.severity == "fail" for p in out["problems"]):
            raise ValueError("The approved version did not pass the page check.")
        self.note(who, "Approved this version.")
        self.store(out, CheckReport(**self.load("report")), approved=a)

    # -- what the page shows -----------------------------------------------------------------------------------
    def view(self):
        m = self.meta
        out = {k: m.get(k) for k in ("id", "created", "finished", "role", "author", "reader", "model", "state", "version", "approved", "problem", "pages", "title", "history", "notice", "asked_as", "checked_as")} | {"brief": m["brief"], "steps": [json.loads(p.read_text()) for p in sorted((self.dir / "steps").glob("*.json"))]}
        if not (self.dir / "draft.json").exists() or m["state"] == "stopped" and not m["version"]:
            return out
        book, lang = self.book, m["brief"]["language"]
        d, rep, lay = self.draft, self.load("report", {}), self.load("layout", {})
        fact = lambda i: (lambda f: {"id": i, "shown": show(f, book, lang), "label": f.label, "place": book.names[f.place].text if f.place in book.names else "", "period": " ".join(day_or(book, x, lang) for x in (f.cycle, f.day) if x), "formula": f.formula, "how": how(f, book, lang), "records": f.records})(book.facts[i])
        def sent(s, part):
            return {"id": s.id, "part": part, "text": fill(s.text, book, lang), "kind": s.kind, "by": s.by, "not_checked": s.not_checked, "finding": s.finding, **({"from": e.get("from"), "who": e["by"]} if (e := m["edits"].get(s.id)) else {}), "before": fill(s.rules_text, book, lang) if s.rules_text and s.rules_text != s.text else None,
                    "facts": [fact(i) for i in dict.fromkeys(refs(s.text)) if i in book.facts], "failures": [f for f in rep.get("failures", []) if f["where"] == s.id]}
        parts = [{"id": "title", "name": "Title", "sentences": [sent(d.title, "title")]}]
        head = ""
        for b in d.blocks:
            if b.kind == "heading":
                head = b.note
                continue
            ss = ([sent(b.title, b.id)] if b.title else []) + [sent(s, b.id) for s in b.sentences] + [sent(Sentence(**v), b.id) for it in b.items for v in it.values() if isinstance(v, dict)]
            if ss:
                parts.append({"id": b.id, "name": b.note or head or {"story": "The story", "summary": "In short", "lead": "The answer"}.get(b.id, b.id.capitalize()), "sentences": ss})
        used = {s.finding for s in sentences_of(d)} | {b.finding for b in d.blocks}
        shown_ids = {s.id for s in sentences_of(d)}
        return out | {
            "findings": [{"id": f.id, "tone": f.tone, "rule": f.rule, "pinned": f.pinned, "dropped": f.dropped, "used": f.id in used, "text": self.lines(f, book), "facts": [fact(i) for i in f.facts if i in book.facts][:14], "evidence": self.evidence(f, book, lang)} for f in self.findings],
            "parts": parts, "checked": rep.get("checked"), "unsure": rep.get("unsure", []), "to_read": rep.get("to_read", []), "failures": [f for f in rep.get("failures", []) if f["where"] not in shown_ids or f["severity"] == "warn"],
            "failed": sum(f["severity"] == "fail" for f in rep.get("failures", [])), "layout": lay, "writing": self.load("writing"), "opinion": self.load("opinion"), "offers": self.offers(book, lang),
            "problems": [dump(p) for p in book.problems], "data_to": book.data_up_to, "facts": len(book.facts), "score": score(self)}

    def offers(self, book, lang):
        o = self.load("offers")
        return o and {"offers": [{"id": x["id"], "text": fill(x["text"], book, lang), "before": fill(x["before"], book, lang)} for x in o["offers"]], "model": o["log"].get("model"), "why": o["log"].get("why"),
                      "rejected": [{"text": x["text"], "why": x["why"]} for x in o["log"].get("rejected", [])], "usd": round(sum(c["usd"] for c in o["log"].get("calls", [])), 4)}

    def lines(self, f, book):
        from .write import Rules
        try:
            return " ".join(fill(s.text, book, self.brief.language) for s in Rules(self.brief, book, self.findings).lines(f))
        except KeyError:
            return f.rule

    def evidence(self, f, book, lang):
        """The table a finding was read from, short enough to look at."""
        t = book.tables.get(f.evidence or "")
        if not t:
            return None
        on = {book.facts[i].place for i in f.facts if i in book.facts} | {book.facts[i].cycle for i in f.facts if i in book.facts}
        cols = t.columns[:5]
        v = lambda r: (lambda x: (x is None, x or 0))(book.facts[r.cells[cols[0].key]].value if r.cells.get(cols[0].key) in book.facts else None)
        rows = sorted(t.rows, key=v)
        rows = [r for r in rows if r.name in on][:6] + [r for r in rows if r.name not in on][: max(0, 8 - len([r for r in rows if r.name in on]))]
        return {"columns": [c.label for c in cols], "more": max(0, len(t.rows) - len(rows)), "rows": [{"name": day_or(book, r.name, lang) + (f", {book.names[r.group].text}" if r.group in book.names and t.level != "lga" else ""), "on": r.name in on, "cells": [show(book.facts[r.cells[c.key]], book, lang) if r.cells.get(c.key) in book.facts else "–" for c in cols]} for r in rows]}

    def raw_fact(self, i):
        book = self.book
        f = book.facts[i]
        q = book.queries.get(f.source.get("query", ""))
        return dump(f) | {"question": q, "shown": show(f, book, self.brief.language)}


def day_or(book, i, lang):
    from .words import day_words
    n = book.names.get(i)
    return i if n is None else day_words(n.text, lang, year=False) if n.level == "cycle_day" else n.text


def how(f, book, lang):
    if "op" in f.source:
        return "worked out from: " + ", ".join(f"{book.facts[a].label} ({show(book.facts[a], book, lang)})" for a in f.source["args"][:4] if a in book.facts) if f.source["op"] != "const" else "a fixed limit"
    if f.num in book.facts and f.den in book.facts:
        return f"{show(book.facts[f.num], book, lang)} ÷ {show(book.facts[f.den], book, lang)}"
    return f"asked as “{f.source.get('query')}”"


def score(run):
    from .rubric import score as s
    try:
        return s(run.brief, run.book, run.findings, run.draft, run.load("report"), run.load("layout"))
    except Exception:
        return None


def prune():
    """For the evaluation's own folders only. A person's report is never deleted to make room."""
    if KEEP <= 0:
        return
    all_ = []
    for p in RUNS.glob("*/run.json"):
        try:
            m = json.loads(p.read_text())
            all_.append((bool(m.get("approved")), m["created"], p.parent))
        except (ValueError, KeyError, OSError):
            continue
    for *_, d in sorted(all_)[: max(0, len(all_) - KEEP)]:
        shutil.rmtree(d, ignore_errors=True)


def make(brief: Brief, *, source=None, model=None, reader=None):
    """The whole thing in one call, for scripts and tests."""
    return Run.create(brief, reader=reader or getattr(source, "person", None), model=bool(model)).go(source, model)


def from_dashboard(model: dict, **over) -> Brief:
    r = dashboard.read(model)
    return Brief(**{**r["brief"], **{k: v for k, v in over.items() if v}, "design": "dashboard", "source": {k: r[k] for k in ("name", "sections", "lost")}})
