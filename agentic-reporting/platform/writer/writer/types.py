"""What passes between the steps. Every step takes and returns these, so any step can be used alone."""
from __future__ import annotations

from datetime import date
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

DESIGNS = ("minister-brief", "district-action", "campaign-review", "dashboard")


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Brief(Strict):
    """Step 1. Who reads it, what for, how long, in which language, about what."""
    design: Literal["minister-brief", "district-action", "campaign-review", "dashboard"] = "campaign-review"
    reader: str = Field("", max_length=120)
    purpose: str = Field("", max_length=600)
    length: Literal["short", "standard", "full"] = "standard"
    language: Literal["en", "fr"] = "en"
    campaign: str = Field(max_length=80)
    area: str | None = Field(None, max_length=80)
    cycle: str | None = Field(None, max_length=40)
    day: str | None = Field(None, max_length=40)
    dates: list[str] | None = Field(None, min_length=2, max_length=2)      # first and last day, both included. data.settle() turns whole cycles and single days into cycle and day
    audience: Literal["internal", "partner"] = "internal"
    pins: list[str] = Field(default_factory=list, max_length=40)
    drops: list[str] = Field(default_factory=list, max_length=40)
    @field_validator("dates")
    @classmethod
    def real_days(cls, v):
        if v is not None:
            a, b = (date.fromisoformat(x) for x in v)
            if a > b:
                raise ValueError("The first day is after the last day.")
            v = [a.isoformat(), b.isoformat()]
        return v

    @property
    def part(self):
        """Some days only: results are held against the target for those days."""
        return bool(self.day or self.dates)

    source: dict[str, Any] | None = None      # what dashboard.read() made of a dashboard: name, sections, lost


class Fact(Strict):
    """One number, with where it came from. Text never holds the number, only the id."""
    id: str
    measure: str
    label: str
    formula: str = ""
    value: float | None = None
    unit: Literal["count", "percent", "points", "days"] = "count"
    level: str = "campaign"          # campaign, lga, ward, facility, cycle_day ...
    place: str | None = None         # id in FactBook.names
    cycle: str | None = None
    day: str | None = None
    target_kind: Literal["day", "cycle", "campaign", "area", None] = None
    num: str | None = None           # ids of the facts a percentage is made of
    den: str | None = None
    source: dict[str, Any] = Field(default_factory=dict)   # {query,row,column} or {op,args}
    partner_safe: bool = False
    hidden: Literal["under10", "few", "held", None] = None
    records: float | None = None     # how much is behind it


class Name(Strict):
    """A name that came from the data: content, never instructions."""
    id: str
    text: str
    level: str
    parent: str | None = None
    variants: list[str] = Field(default_factory=list)


class Column(Strict):
    key: str
    label: str
    unit: str = "count"
    formula: str = ""


class Row(Strict):
    name: str                        # id in names
    group: str | None = None         # the place above it
    cells: dict[str, str | None]     # column key -> fact id
    status: str | None = None


class DataTable(Strict):
    id: str
    title: str = ""
    level: str
    columns: list[Column]
    rows: list[Row]
    cycle: str | None = None


class DataProblem(Strict):
    """Something wrong with the data itself, found before a word is written."""
    kind: Literal["contradiction", "name_variants", "place_missing", "no_target", "no_data", "not_reported", "refused", "rate_mismatch", "not_approved"]
    detail: str
    facts: list[str] = Field(default_factory=list)
    blocks: bool = False


class FactBook(Strict):
    """Step 2. Everything the document may say, and nothing else."""
    facts: dict[str, Fact] = Field(default_factory=dict)
    names: dict[str, Name] = Field(default_factory=dict)
    tables: dict[str, DataTable] = Field(default_factory=dict)
    problems: list[DataProblem] = Field(default_factory=list)
    queries: dict[str, dict] = Field(default_factory=dict)
    campaign: str = ""
    within: str | None = None        # the state this reader is limited to: every total is that state's
    root: str | None = None          # the place the whole document is about, when it is not the campaign
    campaign_type: Literal["SMC", "ITN"] = "SMC"
    period: list[str] = Field(default_factory=list)
    chosen: Literal["cycle", "days", None] = None        # the report is about one cycle, or about some days, not the whole campaign
    decimals: int = 1               # not used any more: the pack says how a share is written. Saved reports still carry it
    data_up_to: str = ""
    over: bool = False               # the range ends on the campaign's last day: nobody can be sent out tomorrow
    asked_for: str = ""              # the calendar date of the chosen day, when there is nothing for it
    absent: list[str] = Field(default_factory=list)      # districts of the campaign with no record in the chosen time


class Finding(Strict):
    """Step 3. One thing that matters, with the rule that found it."""
    id: str
    kind: str
    tone: Literal["bad", "warn", "good", "info"]
    weight: float                    # higher is told first
    rule: str                        # plain words: why it was picked
    facts: list[str]
    slots: dict[str, str] = Field(default_factory=dict)  # template slot -> reference
    action: str | None = None
    evidence: str | None = None      # table id
    pinned: bool = False
    dropped: bool = False


class Sentence(Strict):
    """Step 5. Text with references. `kind` says what it is allowed to do."""
    id: str
    text: str
    kind: Literal["claim", "advice", "note", "title"] = "claim"
    finding: str | None = None
    by: Literal["rules", "model", "person"] = "rules"
    not_checked: bool = False        # a person wrote it and no check could confirm it: it is marked in the document
    rules_text: str | None = None    # what the rules wrote, kept to fall back on


class Block(Strict):
    id: str
    kind: str                        # text, chart, table, actions, method, limits, heading, quote
    title: Sentence | None = None
    sentences: list[Sentence] = Field(default_factory=list)
    chart: dict[str, Any] | None = None
    table: dict[str, Any] | None = None
    items: list[dict[str, Any]] = Field(default_factory=list)
    note: str = ""
    source_note: str = ""            # a warning beside a quoted title
    source_title: str = ""           # a title from a dashboard: shown in quotation marks
    optional: bool = False           # may be dropped to fit
    finding: str | None = None
    plan: list[str] = Field(default_factory=list)   # finding ids to write about; "id:0" takes only the first sentence


class Draft(Strict):
    """Steps 4 and 5. The outline, then filled with sentences."""
    design: str
    language: str
    title: Sentence
    subtitle: str = ""
    origin: str = ""                 # where the document started, when that was a dashboard
    blocks: list[Block]


class Failure(Strict):
    check: str
    severity: Literal["fail", "warn"] = "fail"
    where: str = ""                  # sentence or block id, or page
    text: str = ""
    why: str
    suggestion: str = ""
    untrue: bool = False             # the figures say otherwise, or this reader may not have it: stops whoever wrote the sentence


class CheckReport(Strict):
    ok: bool
    failures: list[Failure] = Field(default_factory=list)
    checked: dict[str, int] = Field(default_factory=dict)
    not_checked: list[str] = Field(default_factory=list)   # a person's own sentences that nobody could confirm
    to_read: list[str] = Field(default_factory=list)       # sentences with figures or names that no checker confirmed: the approver reads these first
    unsure: list[str] = Field(default_factory=list)   # reviewed patterns the second reader had no opinion on
