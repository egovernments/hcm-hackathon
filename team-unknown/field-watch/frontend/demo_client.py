"""Made-up flags for FIELDWATCH_DEMO=1. Same methods as EngineClient, kept in memory, never sent anywhere."""
import copy
from typing import Any, Dict, List, Optional, Sequence, Tuple

from api_client import ApiError, StaleFlag, area_path, sort_flags

DAY = "2030-01-01"
MOVES = {  # copied from the engine's Move.java, for the demo only
    "START_REVIEW": (("NEW",), "IN_REVIEW", None),
    "CONFIRM": (("IN_REVIEW",), "VALIDATED", "finding"),
    "RECORD_ACTION": (("VALIDATED",), "ACTION", "action_type"),
    "CLOSE": (("ACTION",), "CLOSED", "outcome"),
    "DISMISS": (("NEW", "IN_REVIEW", "VALIDATED"), "DISMISSED", None),
}
FINAL = ("CLOSED", "DISMISSED")

RATE = ("R-RATE-01", "Unusually many deliveries in a short time", "high",
        "{m} deliveries were recorded in 10 minutes. The limit is {t}.",
        "Records may have been entered together after the visits.", 20)
HOURS = ("R-HOURS-01", "Deliveries at unusual hours", "medium",
         "{m} deliveries were recorded before 5:00 or after 22:00. The limit is {t}.",
         "Extra hours may have been approved.", 4)
SYNC = ("R-SYNC-01", "Records waited a long time to sync", "medium",
        "A record waited {m} hours to sync. The limit is {t}.",
        "The area may have had no network.", 24)


def _time(hour: int, minute: int = 0) -> str:
    return "%sT%02d:%02d:00Z" % (DAY, hour, minute)


def _flag(flag_id: int, rule: Tuple, measured: int, area: str, hour: int, status: str = "NEW", level: int = 1,
          context: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    rule_id, title, severity, explanation, reason, limit = rule
    trail = [{"at": _time(hour, 5), "actor": "engine", "action": "DETECTED", "from_status": None, "to_status": "NEW",
              "reason_code": None, "note": None}]
    if status != "NEW":
        trail.append({"at": _time(hour, 30), "actor": "demo-supervisor", "action": "START_REVIEW", "from_status": "NEW",
                      "to_status": "IN_REVIEW", "reason_code": None, "note": None})
    if status == "VALIDATED":
        trail.append({"at": _time(hour, 45), "actor": "demo-supervisor", "action": "CONFIRM", "from_status": "IN_REVIEW",
                      "to_status": "VALIDATED", "reason_code": None, "note": None})
    return {
        "id": flag_id, "status": status, "severity": severity, "level": level, "row_version": len(trail), "title": title,
        "explanation": explanation.format(m=measured, t=limit), "innocent_reason": reason,
        "worker_ref": "DEMO-%d" % flag_id, "area_path": area, "day": DAY,
        "rule": {"id": rule_id, "version": 1, "params": {}}, "measured": measured, "threshold": limit,
        "evidence": {"measured_in_demo": measured}, "context": context or {}, "event_at": _time(hour),
        "detected_at": _time(hour, 5), "ack_due_at": _time(hour + 2) if status == "NEW" else None,
        "close_due_at": "2030-01-03T%02d:00:00Z" % hour, "trail": trail,
    }


class DemoClient:
    is_demo = True

    def __init__(self) -> None:
        a, b = "demo-district/block-a/", "demo-district/block-b/"
        rows = [_flag(1, RATE, 34, a + "area-1/", 9), _flag(2, RATE, 23, a + "area-2/", 11, level=2),
                _flag(3, HOURS, 7, b + "area-3/", 17, "IN_REVIEW"),
                _flag(4, SYNC, 31, b + "area-3/", 6, "VALIDATED", context={"finding": "Made-up finding: no network"})]
        self._flags = {f["id"]: f for f in rows}

    def health(self) -> Dict[str, Any]:
        return {"status": "DEMO", "data": "made up"}

    def summary(self) -> Dict[str, Any]:
        is_open = [f for f in self._flags.values() if f["status"] not in FINAL]
        areas = []
        for path in sorted({f["area_path"] for f in is_open}):
            here = [f for f in is_open if f["area_path"] == path]
            areas.append({"area_path": path, "open": len(here), "high": sum(f["severity"] == "high" for f in here)})
        return {"open": len(is_open), "high": sum(a["high"] for a in areas),
                "escalated": sum(f["level"] > 1 for f in is_open), "areas": areas}

    def flags(self, status: Sequence[str] = (), area: Optional[str] = None) -> Tuple[List[Dict[str, Any]], int]:
        found = [copy.deepcopy(f) for f in self._flags.values()
                 if (not status or f["status"] in status) and (not area or f["area_path"].startswith(area_path(area)))]
        return sort_flags(found), len(found)

    def flag(self, flag_id: int) -> Dict[str, Any]:
        if flag_id not in self._flags:
            raise ApiError("Flag not found.", 404, "NOT_FOUND")
        flag = copy.deepcopy(self._flags[flag_id])
        flag["allowed_actions"] = [name for name, move in MOVES.items() if flag["status"] in move[0]]
        return flag

    def activity(self, flag_id: int) -> Dict[str, Any]:
        flag = self.flag(flag_id)
        counts = {8: 6, 9: 9, 10: 7, 11: 8, 12: 4, 14: 6, 15: 8, 16: 5}
        if flag["rule"]["id"] == "R-RATE-01":
            counts[12] = flag["measured"] + 5
        elif flag["rule"]["id"] == "R-HOURS-01":
            counts[22] = flag["measured"]
        return {"worker_ref": flag["worker_ref"], "area_path": flag["area_path"], "date": DAY,
                "hours": [{"hour": h, "deliveries": n} for h, n in sorted(counts.items())],
                "last_sync_at": _time(18), "other_flags": []}

    def transition(self, flag_id: int, action: str, row_version: int, context: Optional[Dict[str, Any]] = None,
                   reason_code: Optional[str] = None, note: Optional[str] = None) -> Dict[str, Any]:
        self.flag(flag_id)
        flag = self._flags[flag_id]
        if flag["row_version"] != row_version:
            raise StaleFlag("Someone else changed this flag. Reload it.", 409, "CHANGED")
        sources, target, needed = MOVES[action]
        if flag["status"] not in sources:
            raise ApiError("%s is not possible from %s." % (action, flag["status"]), 422, "MOVE_NOT_ALLOWED")
        merged = {**flag["context"], **(context or {})}
        if (needed and not merged.get(needed)) or (action == "DISMISS" and not (reason_code and note)):
            raise ApiError("Fill in the missing fields first.", 422, "MISSING_FIELD")
        flag["trail"].append({"at": _time(20, len(flag["trail"])), "actor": "demo-supervisor", "action": action,
                              "from_status": flag["status"], "to_status": target, "reason_code": reason_code, "note": note})
        flag.update(status=target, context=merged, row_version=row_version + 1, ack_due_at=None)
        if target in FINAL:
            flag["close_due_at"] = None
        return self.flag(flag_id)
