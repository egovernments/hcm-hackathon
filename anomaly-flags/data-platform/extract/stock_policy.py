"""Which side of a stock transfer is loaded. Both ends of every transfer are logged at the source (a DISPATCHED row by the
sender and a RECEIVED row by the receiver); loading both would double count. POLICY v1 (an assumption to be confirmed against
real data in a later, separately approved step):

  ISSUE  : transactiontype DISPATCHED, sender WAREHOUSE -> receiver STAFF       (the warehouse's dispatch record)
  RETURN : transactiontype RECEIVED, reason RETURNED, sender STAFF -> receiver WAREHOUSE   (the warehouse's receipt record)

Everything else (the counterpart ends, warehouse-to-warehouse moves, other reasons) is excluded and only COUNTED, by a label
built from a closed vocabulary so that no free text from the source can reach a manifest.
"""
from __future__ import annotations

POLICY_VERSION = "v1"
POLICY_RULES = (
    "ISSUE: DISPATCHED, WAREHOUSE->STAFF",
    "RETURN: RECEIVED reason RETURNED, STAFF->WAREHOUSE",
)
_TYPES = {"DISPATCHED", "RECEIVED"}
_REASONS = {"RECEIVED", "RETURNED", "NONE"}
_PARTIES = {"STAFF", "WAREHOUSE"}


def _norm(v) -> str:
    return "" if v is None else str(v).strip().upper()


def _vocab(v: str, allowed: set[str]) -> str:
    return v if v in allowed else ("NONE" if v == "" and "NONE" in allowed else "OTHER")


def classify(raw: dict) -> tuple[str, bool]:
    """Return (label, selected). The label is safe to put in a manifest."""
    t, reason = _norm(raw.get("transactiontype")), _norm(raw.get("transactionreason"))
    s, r = _norm(raw.get("sendertype")), _norm(raw.get("receivertype"))
    if t == "DISPATCHED" and s == "WAREHOUSE" and r == "STAFF":
        return "ISSUE", True
    if t == "RECEIVED" and reason == "RETURNED" and s == "STAFF" and r == "WAREHOUSE":
        return "RETURN", True
    label = f"{_vocab(t, _TYPES)}/{_vocab(reason, _REASONS)}/{_vocab(s, _PARTIES)}->{_vocab(r, _PARTIES)}"
    return label, False
