"""The `villages` block /match answers for the made-up tenant three-maps, kept as a file that
project-factory's tests read too, so the handover between the two is checked on both sides.

The file is never edited by hand. After a change to /match that is meant to change it:

    .venv/bin/python -m tests.match_fixture
"""

import json

from app.settings import ROOT
from tests.test_match import match

PATH = ROOT / "fixtures" / "match-three-maps-villages.json"
REGENERATE = ".venv/bin/python -m tests.match_fixture"
SIDES = [
    {"hierarchyType": name} for name in ("ADMIN", "HEALTH", "CENSUS")
]  # ADMIN is the reference


# The whole answer with its pictures, which the page's own tests read (tests/web).
PAGE_PATH = ROOT / "tests" / "web" / "match-three-maps-answer.json"


def answer(**more) -> dict:
    return match(tenantId="three-maps", first=None, second=None, sides=SIDES, **more)


def text() -> str:
    return json.dumps(answer()["villages"], indent=2) + "\n"


def page_text() -> str:
    return json.dumps(answer(includeMatrix=True, includeLayout=True), indent=1) + "\n"


if __name__ == "__main__":
    PATH.write_text(text())
    PAGE_PATH.write_text(page_text())
    print(f"wrote {PATH.relative_to(ROOT)} and {PAGE_PATH.relative_to(ROOT)}")
