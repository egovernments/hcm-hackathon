# DIGIT look for Superset 6.1. In superset_config.py:  from digit_config import *
# Needs digit-theme.json beside this file, and ui/shared mounted read-only at /app/superset/static/assets/digit (fonts).
import json
from pathlib import Path

from superset.config import THEME_DEFAULT as _BASE

_digit = json.loads((Path(__file__).parent / "digit-theme.json").read_text())
THEME_DEFAULT = {**_digit, "token": {**_BASE["token"], **_digit["token"]}}
THEME_DARK = None  # DIGIT publishes no dark palette. None forces this one look on everyone

# Chart colours: ui/shared/tokens.json, theme "digit", in the order that keeps neighbours apart for colour-blind readers
EXTRA_CATEGORICAL_COLOR_SCHEMES = [{
    "id": "digit", "label": "DIGIT", "description": "Campaign reports", "isDefault": True,
    "colors": ["#048BD0", "#B88A00", "#A83A78", "#6F8F1A", "#8E29BF", "#0B9A8A"],
}]
EXTRA_SEQUENTIAL_COLOR_SCHEMES = [{
    "id": "digit_blue", "label": "DIGIT blue", "description": "Little to much", "isDiverging": False, "isDefault": True,
    "colors": ["#D3E6EE", "#9CC4D4", "#5B9BB3", "#1F6F8F", "#0B4B66"],
}]
