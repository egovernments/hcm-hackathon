"""Rule sets by campaign type, as a system administrator sets them.

Three levels, each starting from the one before:
1. the standard set: the rules and thresholds of the rules file;
2. the campaign type: which rules a type of campaign gets and its thresholds. The rules file prepares these and an
   administrator can change them here. A change reaches every campaign of the type;
3. one campaign: a supervisor switches a rule off or changes a threshold (ruleset.py).

The administrator's choices are kept in the store and folded into the rules document, so everything that reads
`campaign_types` (ruleset.py, the daily run, the hourly check) sees them without knowing where they came from.
"""
import math
import re

from . import ruleset

KEY = re.compile(r"^[A-Z][A-Z0-9_-]{1,19}$")


class TypeRefused(ValueError):
    pass


def _ids(rules):
    return [r["id"] for r in rules["rules"]]


def _base(rules, added):
    """The campaign types before any administrator change: those of the rules file, then the ones added here."""
    ids, types = _ids(rules), dict(rules.get("campaign_types") or {})
    types.setdefault(ruleset.DEFAULT, dict(name="Any campaign", rules=ids))
    for key, name in added.items():
        types.setdefault(key, dict(name=name, rules=ids))
    return types


def merged(rules: dict, settings: dict, added: dict) -> dict:
    """The rules document with the administrator's choices folded into `campaign_types`."""
    ids, types = _ids(rules), {}
    for key, base in _base(rules, added).items():
        s = settings.get(key, {})
        included = [i for i in ids if s.get(i, {}).get("included", i in base["rules"])]
        over = {i: {**base.get("thresholds", {}).get(i, {}), **s.get(i, {}).get("thresholds", {})} for i in ids}
        types[key] = dict(base, rules=included, thresholds={i: o for i, o in over.items() if o})
    return dict(rules, campaign_types=types)


def clean(rules: dict, added: dict, key: str, body: dict) -> dict:
    """A checked rule set for one type: rule id -> what differs from the prepared set. Empty when nothing differs."""
    types = _base(rules, added)
    if key not in types:
        raise TypeRefused("There is no campaign type with this key.")
    given = body.get("rules")
    if not isinstance(given, dict):
        raise TypeRefused("'rules' must be an object: rule id -> {included, thresholds}.")
    base, by_id, out = types[key], {r["id"]: r for r in rules["rules"]}, {}
    for rule_id, want in given.items():
        if rule_id not in by_id or not isinstance(want, dict):
            raise TypeRefused(f"There is no rule called '{rule_id}'.")
        prepared = {**by_id[rule_id]["thresholds"], **base.get("thresholds", {}).get(rule_id, {})}
        included = want.get("included", rule_id in base["rules"])
        if not isinstance(included, bool):
            raise TypeRefused("'included' must be true or false.")
        thresholds = want.get("thresholds", {})
        if not isinstance(thresholds, dict):
            raise TypeRefused("'thresholds' must be an object.")
        changed = {}
        for name, value in thresholds.items():
            if name not in prepared:
                raise TypeRefused(f"Rule '{rule_id}' has no threshold called '{name}'.")
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value < 0:
                raise TypeRefused(f"Threshold '{name}' must be a number, zero or more.")
            standard = by_id[rule_id]["thresholds"][name]
            if ruleset.is_share(standard) and value > 1:
                raise TypeRefused(f"Threshold '{name}' is a share: give a value from 0 to 1.")
            if isinstance(standard, int) and not ruleset.is_share(standard) and value != int(value):
                raise TypeRefused(f"Threshold '{name}' must be a whole number.")
            if value != prepared[name]:
                changed[name] = value
        if changed or included != (rule_id in base["rules"]):
            out[rule_id] = dict(included=included, thresholds=changed)
    if not any(s.get("included", i in base["rules"]) for i, s in {**{i: {} for i in by_id}, **out}.items()):
        raise TypeRefused("A campaign type needs at least one rule.")
    return out


def describe(rules: dict, settings: dict, added: dict, campaigns: list) -> list:
    """Every campaign type with its rule set, for the administrator's page. campaigns: [{name, type}] that exist here."""
    doc, base, out = merged(rules, settings, added), _base(rules, added), []
    for key, entry in doc["campaign_types"].items():
        now, s, listed = ruleset.defaults(doc, key), settings.get(key, {}), []
        for r in rules["rules"]:
            prepared = {**r["thresholds"], **base[key].get("thresholds", {}).get(r["id"], {})}
            value = {**prepared, **s.get(r["id"], {}).get("thresholds", {})}
            listed.append(dict(
                id=r["id"], name=r["name"], severity=r["severity"], when=r["when"], check=r.get("check", "daily"),
                included=r["id"] in now, changed=r["id"] in s, changed_by=s.get(r["id"], {}).get("by", ""), changed_at=s.get(r["id"], {}).get("at", ""),
                thresholds=[dict(name=k, value=value[k], standard=d, prepared=prepared[k], share=ruleset.is_share(d)) for k, d in r["thresholds"].items()]))
        inc = [r for r in listed if r["included"]]
        out.append(dict(
            key=key, name=entry["name"], added=key in added and key not in (rules.get("campaign_types") or {}), rules=listed,
            in_set=len(inc), of=len(listed), hourly=sum(1 for r in inc if r["check"] == "hourly"), changed=len(s),
            differ=sum(1 for r in inc for t in r["thresholds"] if t["value"] != t["standard"]),
            campaigns=[c["name"] for c in campaigns if ruleset.type_of(doc, c["type"])[0] == key]))
    return out


class TypeSets:
    """What the administrator's page does. store: where the choices are kept. campaigns: () -> [{name, type}]."""

    def __init__(self, store, rules, campaigns=lambda: []):
        self.store, self.rules, self.campaigns = store, rules, campaigns

    def doc(self):
        return merged(self.rules, self.store.type_settings(), self.store.added_types())

    def view(self):
        return dict(rules_version=self.rules["version"], applies="to every campaign of the type, from its next run and next hourly check",
                    types=describe(self.rules, self.store.type_settings(), self.store.added_types(), self.campaigns()))

    def save(self, key, body, by=""):
        self.store.set_type_settings(key, clean(self.rules, self.store.added_types(), key, body), by)
        return self.view()

    def reset(self, key):
        """Back to the prepared set of the type."""
        if key not in _base(self.rules, self.store.added_types()):
            raise TypeRefused("There is no campaign type with this key.")
        self.store.set_type_settings(key, {}, "")
        return self.view()

    def add(self, key, name, by=""):
        key, name = str(key or "").strip().upper(), " ".join(str(name or "").split())[:60]
        if not KEY.match(key):
            raise TypeRefused("The key is 2 to 20 capital letters, digits, '-' or '_', starting with a letter.")
        if not name:
            raise TypeRefused("Give the campaign type a name.")
        if key in _base(self.rules, self.store.added_types()):
            raise TypeRefused("A campaign type with this key already exists.")
        self.store.add_type(key, name, by)
        return self.view()

    def copy(self, key, source, by=""):
        """Make the set of one type equal to another's, as it stands now."""
        doc = self.doc()
        if source not in doc["campaign_types"] or source == key:
            raise TypeRefused("Choose another campaign type to copy from.")
        want = ruleset.defaults(doc, source)
        body = {i: dict(included=i in want, thresholds=want.get(i, {})) for i in _ids(self.rules)}
        return self.save(key, dict(rules=body), by)
