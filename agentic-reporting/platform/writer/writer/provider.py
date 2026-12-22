"""The only door to a model. One call: words in, a checked shape out. Everything else in the writer works without it.

The key comes from the environment and nowhere else (`ANTHROPIC_API_KEY=...`), and only when
WRITER_MODEL names a model. It is never written, logged or passed on. Every call is paid for in advance in the ledger, at its
worst possible price, so the daily limit holds even with several calls at once."""
import base64, fcntl, hashlib, json, os, time
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Protocol, TypeVar

from pydantic import BaseModel, ValidationError

ROOT = Path(__file__).resolve().parent.parent
T = TypeVar("T", bound=BaseModel)
# US dollars for a million tokens in and out (Claude API price list, read 2026-12-22). An unknown model is charged as the dearest.
PRICES = {"claude-opus-5-6": (4, 20), "claude-sonnet-5-6": (2, 10), "claude-haiku-5-5": (0.5, 2.5), "claude-opus-5-5": (4, 20), "claude-sonnet-5-5": (2, 10), "claude-sonnet-5": (2, 10), "claude-opus-4-8": (5, 25)}
DEAREST = (10, 50)
EFFORT = os.environ.get("WRITER_EFFORT", "medium")


class ModelProblem(Exception):
    """The model gave nothing usable. `kind` is for the run page; the document goes on with the rules' words."""
    def __init__(self, kind, detail):
        super().__init__(detail)
        self.kind = kind


class Provider(Protocol):
    name: str

    def ask(self, purpose: str, system: str, content: str, shape: type[T], *, images: list[bytes] = (), max_tokens: int = 8000) -> tuple[T, dict]: ...


class Ledger:
    """What was spent, one line for each call. Holds times, models, tokens and dollars: never words and never the key."""
    def __init__(self, path=None, daily=None):
        self.path = Path(path or os.environ.get("WRITER_LEDGER", ROOT / "runs/spend.jsonl"))
        self.daily = float(os.environ.get("WRITER_DAILY_USD", "5")) if daily is None else daily
        self.path.parent.mkdir(parents=True, exist_ok=True)

    @contextmanager
    def locked(self):
        with open(self.path, "a+") as f:
            fcntl.flock(f, fcntl.LOCK_EX)
            f.seek(0)
            yield f, [json.loads(x) for x in f if x.strip()]

    @staticmethod
    def today():
        return datetime.now(timezone.utc).strftime("%Y-%m-%d")

    @classmethod
    def total(cls, lines, day):
        held, spent = {}, 0.0
        for x in lines:
            if x["day"] == day:
                if x["kind"] == "hold":
                    held[x["id"]] = x["usd"]
                else:
                    held.pop(x["id"], None)
                    spent += x["usd"]
        return spent + sum(held.values())          # a call that never reported back counts at its worst price

    def spent(self, day=None):
        with self.locked() as (_, lines):
            return self.total(lines, day or self.today())

    def hold(self, usd, model, purpose):
        with self.locked() as (f, lines):
            now = self.total(lines, self.today())
            if now + usd > self.daily:
                raise ModelProblem("budget", f"Today's limit is ${self.daily:.2f}, ${now:.2f} is spent and this call could cost ${usd:.2f}.")
            id = hashlib.sha256(f"{time.time_ns()}{os.getpid()}".encode()).hexdigest()[:12]
            f.write(json.dumps({"kind": "hold", "id": id, "day": self.today(), "at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "model": model, "purpose": purpose, "usd": round(usd, 6)}) + "\n")
            return id

    def settle(self, id, usd, model, tin, tout, seconds):
        with self.locked() as (f, lines):
            day = next(x["day"] for x in lines if x["id"] == id)
            f.write(json.dumps({"kind": "paid", "id": id, "day": day, "model": model, "in": tin, "out": tout, "seconds": round(seconds, 1), "usd": round(usd, 6)}) + "\n")


def price(model, tin, tout):
    a, b = PRICES.get(model, DEAREST)
    return (tin * a + tout * b) / 1e6


class ClaudeProvider:
    """Claude, through Anthropic's own Python SDK."""
    def __init__(self, model="claude-opus-5-6", *, key=None, ledger=None, base_url=None):
        import anthropic
        key = key or os.environ.get("ANTHROPIC_API_KEY")
        if not key:
            raise ModelProblem("no key", "No key was given to this process.")
        self.sdk, self.name, self.ledger = anthropic, model, ledger or Ledger()
        self.client = anthropic.Anthropic(api_key=key, base_url=base_url, timeout=180, max_retries=1)

    def ask(self, purpose, system, content, shape, *, images=(), max_tokens=8000):
        a = self.sdk
        parts = [{"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": base64.b64encode(i).decode()}} for i in images] + [{"type": "text", "text": content}]
        tin = (len(system) + len(content.encode())) / 2.5 + 5000 * len(images) + 1500      # on the high side on purpose
        worst = max(price(self.name, tin, max_tokens), price("claude-opus-4-8", tin, max_tokens))
        id = self.ledger.hold(worst, self.name, purpose)
        t = time.time()
        extra = {} if "haiku" in self.name else {"betas": ["server-side-fallback-2026-07-01"], "fallbacks": "default"}
        try:
            r = self.client.beta.messages.create(model=self.name, max_tokens=max_tokens, system=system, messages=[{"role": "user", "content": parts}],
                                                 output_config={"effort": EFFORT, "format": {"type": "json_schema", "schema": a.transform_schema(shape)}}, **extra)
        except a.AuthenticationError:
            self.ledger.settle(id, 0, self.name, 0, 0, time.time() - t)
            raise ModelProblem("key refused", "The key was not accepted. It may have expired.") from None
        except a.NotFoundError:
            self.ledger.settle(id, 0, self.name, 0, 0, time.time() - t)
            raise ModelProblem("no model", f"{self.name} is not available to this key.") from None
        except a.RateLimitError:
            self.ledger.settle(id, 0, self.name, 0, 0, time.time() - t)
            raise ModelProblem("busy", "Too many calls at the moment.") from None
        except a.APIStatusError as e:
            if e.status_code < 500:
                self.ledger.settle(id, 0, self.name, 0, 0, time.time() - t)
            raise ModelProblem("refused call", f"The service answered {e.status_code}.") from None
        except a.APIConnectionError:
            raise ModelProblem("no answer", "The service could not be reached.") from None    # the hold stays: it may have been billed
        its = getattr(r.usage, "iterations", None) or []
        sums = [(getattr(i, "model", None) or r.model, i.input_tokens, i.output_tokens) for i in its if getattr(i, "input_tokens", None) is not None] or [(r.model, r.usage.input_tokens, r.usage.output_tokens)]
        usd = sum(price(m, x, y) for m, x, y in sums)
        use = {"model": r.model, "in": sum(x for _, x, _ in sums), "out": sum(y for *_, y in sums), "usd": round(usd, 5), "seconds": round(time.time() - t, 1), "stop": r.stop_reason}
        self.ledger.settle(id, usd, r.model, use["in"], use["out"], use["seconds"])
        if r.stop_reason != "end_turn":
            raise ModelProblem(r.stop_reason or "no reason", f"The model stopped early: {r.stop_reason}.")
        try:
            return shape.model_validate_json("".join(b.text for b in r.content if b.type == "text")), use
        except ValidationError:
            raise ModelProblem("shape", "The answer did not have the agreed shape.") from None


class Recorded:
    """A stand-in for tests: answers from a list, in order. An answer may be a dict, a function of the content, or a problem."""
    def __init__(self, answers, name="stand-in"):
        self.answers, self.name, self.seen = list(answers), name, []

    def ask(self, purpose, system, content, shape, *, images=(), max_tokens=8000):
        self.seen.append({"purpose": purpose, "system": system, "content": content, "images": len(images)})
        if not self.answers:
            raise ModelProblem("no answer", "The stand-in has no more answers.")
        a = self.answers.pop(0)
        a = a(content) if callable(a) else a
        if isinstance(a, ModelProblem):
            raise a
        try:
            return shape.model_validate(a), {"model": self.name, "in": 0, "out": 0, "usd": 0.0, "seconds": 0.0, "stop": "end_turn"}
        except ValidationError:
            raise ModelProblem("shape", "The answer did not have the agreed shape.") from None


def from_env():
    """The model this process may use, or None. Off unless WRITER_MODEL is set and a key was handed in."""
    m = os.environ.get("WRITER_MODEL", "").strip()
    return ClaudeProvider(m) if m and os.environ.get("ANTHROPIC_API_KEY") else None
