"""Load an HCM-shaped dataset directory (CSV + JSON) into DataFrames.

This is the single seam between data and rules. To run on real HCM data, write
an adapter (e.g. ClickHouse -> these same tables) that produces the same files;
nothing downstream changes. See docs/DATA_MAPPING.md.
"""
import json
from dataclasses import dataclass
from pathlib import Path

import pandas as pd


@dataclass
class Dataset:
    meta: dict
    events: pd.DataFrame
    pings: pd.DataFrame
    syncs: pd.DataFrame
    load: pd.DataFrame
    households: pd.DataFrame
    beneficiaries: pd.DataFrame
    workers: pd.DataFrame
    supervisors: pd.DataFrame
    teams: pd.DataFrame
    areas: dict          # team_id -> [(lat, lon), ...]
    truth: pd.DataFrame  # may be empty for real data

    @property
    def utc_offset_min(self) -> int:
        return int(self.meta.get("utc_offset_minutes", 0))

    def local_minute(self, ts_ms: int) -> float:
        """Minutes since local midnight of the event's own local day."""
        total = ts_ms / 60000 + self.utc_offset_min
        return total % 1440

    def local_hour_bucket(self, ts_ms: int) -> int:
        return int((ts_ms / 60000 + self.utc_offset_min) // 60)

    def day_start_ms(self) -> int:
        """Local midnight of the campaign day, in epoch ms."""
        from datetime import datetime, timedelta, timezone
        d = datetime.fromisoformat(self.meta["date"]).replace(
            tzinfo=timezone(timedelta(minutes=self.utc_offset_min)))
        return int(d.timestamp() * 1000)

    def at(self, hhmm: str) -> int:
        h, m = (int(x) for x in hhmm.split(":"))
        return self.day_start_ms() + (h * 60 + m) * 60000

    def supervisor_of_team(self, team_id: str) -> str:
        return self.teams.set_index("team_id").loc[team_id, "supervisor_id"]


def load(path) -> Dataset:
    p = Path(path)
    rd = lambda n: pd.read_csv(p / n)
    truth_path = p / "ground_truth.csv"
    return Dataset(
        meta=json.loads((p / "meta.json").read_text()),
        events=rd("delivery_events.csv"), pings=rd("gps_pings.csv"),
        syncs=rd("sync_records.csv"), load=rd("load_issued.csv"),
        households=rd("households.csv"), beneficiaries=rd("beneficiaries.csv"),
        workers=rd("workers.csv"), supervisors=rd("supervisors.csv"), teams=rd("teams.csv"),
        areas={t: [tuple(pt) for pt in poly]
               for t, poly in json.loads((p / "team_areas.json").read_text()).items()},
        truth=pd.read_csv(truth_path) if truth_path.exists() else pd.DataFrame(),
    )
