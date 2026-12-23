"""What the engine must know about a campaign besides its rules."""
import json
from datetime import date, datetime, time
from zoneinfo import ZoneInfo


def rings(geometry, code):
    """Outer rings of a GeoJSON Polygon or MultiPolygon, as (longitude, latitude)."""
    if not geometry:
        return []
    shapes = {"Polygon": lambda c: [c], "MultiPolygon": lambda c: c}.get(geometry["type"])
    if not shapes:
        raise ValueError(f"{code}: an outline must be a Polygon or MultiPolygon")
    return [[(float(p[0]), float(p[1])) for p in polygon[0]]
            for polygon in shapes(geometry["coordinates"])]


class Campaign:
    def __init__(self, data, day):
        self.data, self.day = data, day
        self.tenant, self.number = data["tenantId"], data["campaignNumber"]
        self.zone = ZoneInfo(data["timeZone"])
        self.campaign_day = (day - date.fromisoformat(data["startDate"])).days + 1
        if not 1 <= self.campaign_day <= data["totalDays"]:
            raise ValueError(f"{day} is outside the campaign")
        self.meeting_at = datetime.combine(
            day, time.fromisoformat(data["meetingTime"]), self.zone)
        self.boundaries = {b["code"]: b for b in data["boundaries"]}
        self.team_names = {t["login"]: t["name"] for t in data["teams"]}
        self.assignments = {t["login"]: t["boundaryCode"] for t in data["teams"]}
        self.outlines = [(b["code"], ring) for b in data["boundaries"]
                         for ring in rings(b.get("geometry"), b["code"])]

    @classmethod
    def load(cls, path, day=None):
        with open(path, encoding="utf8") as f:
            data = json.load(f)
        return cls(data, day or datetime.now(ZoneInfo(data["timeZone"])).date())

    def teams_of(self, boundary):
        return ", ".join(self.team_names[t] for t, b in self.assignments.items() if b == boundary)

    def query_params(self):
        return {"tenant": self.tenant, "campaign": self.number, "day": self.day.isoformat(),
                "campaignDay": self.campaign_day, "totalDays": self.data["totalDays"],
                "timeZone": self.data["timeZone"], "assignments": self.assignments,
                "outlines": self.outlines}
