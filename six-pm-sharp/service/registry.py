"""The campaigns this service offers: the main one and any others set up beside it. Each has its own days and store.

The rule sets by campaign type are shared: a change by the administrator reaches every campaign of the type.
"""
import re

from . import ruleset

SLUG = re.compile(r"^[a-z0-9][a-z0-9-]{0,39}$")
MAIN = "main"


class Campaigns:
    def __init__(self):
        self.items = {}  # slug -> (Days, info); the first one added is the main campaign

    def add(self, slug, days, **info):
        if not SLUG.match(slug) or slug in self.items:
            raise ValueError(f"Campaign key '{slug}' is not usable: lower-case letters, digits and '-', and not used twice.")
        self.items[slug] = (days, dict(info, slug=slug, main=not self.items))
        return days

    def get(self, slug):
        """The Days of one campaign, or None."""
        found = self.items.get(slug)
        return found[0] if found else None

    def of_types(self):
        return [d.campaign_of for d, _ in self.items.values()]

    def areas(self):
        """The health facility areas of the main campaign: the same campaign run in more than one area. Names and keys
        only, so everyone who is signed in may read it, also the one who only sees the confirmed plan."""
        rows = [dict(slug=slug, main=info["main"], name=days.campaign_of["name"], area=info.get("area")) for slug, (days, info) in self.items.items()]
        root = rows[0]["name"].split(" \u00b7 ")[0] if rows else None
        return [r for r in rows if r["name"].split(" \u00b7 ")[0] == root]

    def listing(self, with_figures=True):
        out = []
        for days, info in self.items.values():
            cfg = days.rules_config()
            row = dict(info, name=days.campaign_of["name"], type=cfg["campaign_type"], type_name=cfg["campaign_type_name"], today=days.today,
                       days=len(list(days.known_days())), rules_on=cfg["on"], rules_off=cfg["off"], rules_changed=cfg["changed"], figures=None)
            if with_figures:
                try:  # reading the figures runs the days up to today once; a campaign that cannot be read is still listed
                    c = days.campaign()
                    row["figures"] = dict(target=c["target"], done=c["done"], percent=c["percent"], finish_day=c["finish_day"], total_days=c["total_days"])
                except Exception as e:  # noqa: BLE001 - any failure to read one campaign must not hide the others
                    row["error"] = type(e).__name__
            out.append(row)
        return out


def type_key(rules_doc, campaign_type):
    return ruleset.type_of(rules_doc, campaign_type)[0]
