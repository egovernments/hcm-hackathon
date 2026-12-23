"""How far the data goes: the hour of the last visit in the campaign and the place a report is about. One definition for everybody who reads it,
whatever else they may see; dates, cycles and other filters of the report don't count."""
from datetime import timedelta
from zoneinfo import ZoneInfo

from . import policy, ranges
from .fmt import parse_time
from .lens import Refused, Unavailable


def of_places(filters):
    """The report's filters that say which place it is about, as the data service takes them for this question."""
    levels = ("state", *policy.config()["place_order"])
    return [{"dimension": f["dimension"], "op": f.get("op", "eq"), "value": f["value"]} for f in filters if f["dimension"] in levels and f.get("op", "eq") in ("eq", "in")]


def last_data(lens, spec, w, cfg, now_s, zone, filters=()):
    """When the newest record was made, in words; "" when there are no records, None when it can't be told. Clock times come by the hour."""
    m = cfg["last_measure"]
    fs = [{"dimension": cfg["campaign_field"], "op": "eq", "value": spec["campaign"]}] if spec.get("campaign") else []
    fs = {"filters": fs + of_places(filters)} if fs or of_places(filters) else {}

    def words(at):
        a = parse_time(at).astimezone(ZoneInfo(zone))
        b = a + timedelta(hours=1)
        t = lambda x: f"{x.hour % 12 or 12} {'am' if x.hour < 12 else 'pm'}"
        return f"{only_day(a.date().isoformat())}, {t(a) if t(a)[-2:] != t(b)[-2:] else t(a)[:-3]} to {t(b)}"

    def only_day(d):
        return ranges.days(d[:10], d[:10])

    try:  # the data service's own answer: the last day also counts when its visits may not show their hour
        got = lens.ask({"kind": "data_up_to", **fs}, now_s)["data"]
        return "" if not got["day"] else words(got["from"]) if got.get("from") else only_day(got["day"])
    except (Refused, Unavailable, KeyError, TypeError):
        pass  # it doesn't know this question, or not for this person: worked out from the counts by hour
    if m not in w.measures:
        return None
    try:
        rows = lens.ask({"kind": "series", "measure": m, "grain": "hour", "time": {"last": "14d"}, **fs}, now_s)["data"]["rows"]
        # Midnight in every row means the hours were taken out, not that everything came at night: then only the day is named.
        if any(r["group"][11:16] != "00:00" for r in rows):
            return words(rows[-1]["group"])
        rows = lens.ask({"kind": "series", "measure": m, "grain": "day", **fs}, now_s)["data"]["rows"]
        return only_day(rows[-1]["group"]) if rows else ""
    except Refused:
        return None
