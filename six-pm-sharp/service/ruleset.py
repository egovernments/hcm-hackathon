"""Which rules apply to one campaign, and with which thresholds.

The rules file lists, for each campaign type, the rules prepared for it and any threshold that differs.
Every prepared rule is on by default. A supervisor can switch a rule off or change a threshold for the
campaign; that choice is kept in the store and can be reset to the default.
"""
import math

DEFAULT = "DEFAULT"


class SettingRefused(ValueError):
    pass


def type_of(rules: dict, campaign_type: str):
    """The key and entry of the campaign type. A type the file does not know gets the default set."""
    types = rules.get("campaign_types") or {}
    key = campaign_type if campaign_type in types else DEFAULT
    entry = types.get(key) or dict(name="Any campaign", rules=[r["id"] for r in rules["rules"]])
    return key, entry


def defaults(rules: dict, campaign_type: str) -> dict:
    """rule id -> default thresholds, for the rules prepared for this campaign type, in the order of the file."""
    _, entry = type_of(rules, campaign_type)
    wanted, over = set(entry["rules"]), entry.get("thresholds", {})
    return {r["id"]: {**r["thresholds"], **over.get(r["id"], {})} for r in rules["rules"] if r["id"] in wanted}


def clean(rules: dict, campaign_type: str, rule_id: str, body: dict, current: dict = None) -> dict:
    """A checked setting for one rule: enabled, and the thresholds that differ from the default."""
    base = defaults(rules, campaign_type)
    if rule_id not in base:
        raise SettingRefused("This rule is not part of the set for this campaign type.")
    current = current or {}
    enabled = body.get("enabled", current.get("enabled", True))
    if not isinstance(enabled, bool):
        raise SettingRefused("'enabled' must be true or false.")
    changed = dict(current.get("thresholds", {}))
    given = body.get("thresholds", {})
    if not isinstance(given, dict):
        raise SettingRefused("'thresholds' must be an object.")
    for name, value in given.items():
        if name not in base[rule_id]:
            raise SettingRefused(f"This rule has no threshold called '{name}'.")
        # json accepts NaN and Infinity: a NaN threshold would never be reached and would switch the rule off unseen
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value < 0:
            raise SettingRefused(f"Threshold '{name}' must be a number, zero or more.")
        default = base[rule_id][name]
        if is_share(default) and value > 1:
            raise SettingRefused(f"Threshold '{name}' is a share: give a value from 0 to 1.")
        if isinstance(default, int) and not is_share(default) and value != int(value):
            raise SettingRefused(f"Threshold '{name}' must be a whole number.")
        changed[name] = value
    changed = {k: v for k, v in changed.items() if v != base[rule_id][k]}
    return dict(enabled=enabled, thresholds=changed)


def is_share(default) -> bool:
    """A threshold whose default is a fraction below one is a share of something, shown as a percentage."""
    return isinstance(default, float) and default < 1


def effective(rules: dict, campaign_type: str, settings: dict) -> dict:
    """The rules to evaluate: prepared for the type, not switched off, with the campaign's thresholds."""
    base = defaults(rules, campaign_type)
    out = []
    for r in rules["rules"]:
        s = settings.get(r["id"], {})
        if r["id"] in base and s.get("enabled", True):
            out.append(dict(r, thresholds={**base[r["id"]], **s.get("thresholds", {})}))
    return dict(rules, rules=out)


def describe(rules: dict, campaign_type: str, settings: dict) -> list:
    """Every prepared rule with its default and current setting, for the rules page."""
    base = defaults(rules, campaign_type)
    out = []
    for r in rules["rules"]:
        if r["id"] not in base:
            continue
        s = settings.get(r["id"], {})
        now = {**base[r["id"]], **s.get("thresholds", {})}
        enabled = s.get("enabled", True)
        out.append(dict(
            id=r["id"], name=r["name"], severity=r["severity"], when=r["when"], risk=r["risk"], version=r["version"],
            check=r.get("check", "daily"), enabled=enabled, changed=(not enabled) or now != base[r["id"]],
            thresholds=[dict(name=k, value=now[k], default=d, share=is_share(d)) for k, d in base[r["id"]].items()],
            actions=[a["label"] for a in r["actions"]], changed_by=s.get("by", ""), changed_at=s.get("at", "")))
    return out
