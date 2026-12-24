"""The checks of L3 and the issues they raise (docs/database.md, Ch 11.2)."""

from __future__ import annotations

from collections import defaultdict

from sqlalchemy.orm import Session

from app.adapters.db.models import BoundaryMatch, IssueSeverity, IssueType
from app.services.boundary_matching.names import SETTLEMENT
from app.services.boundary_matching.queries import TO_DECIDE, matches_in_use
from app.services.issues.commands import BOUNDARY_UNMATCHED, NewIssue, sync_issues
from app.utils.ids import sha256_bytes

SAME_BOUNDARY = "same_boundary"
RULES = (BOUNDARY_UNMATCHED, SAME_BOUNDARY)

SHOWN = 5  # examples in a message
KEPT_IN_EVIDENCE = 100


def check_places(session: Session, microplan_id: str) -> None:
    session.flush()
    matches = sorted(session.scalars(matches_in_use(microplan_id)), key=lambda m: (m.level, m.name_in_file))
    found = [*_undecided(matches), *_same_boundary(matches)]
    sync_issues(session, microplan_id, found, rules=RULES)


def _undecided(matches: list[BoundaryMatch]) -> list[NewIssue]:
    """One issue for the whole plan: the matching screen has the list."""
    places = [m for m in matches if m.status in TO_DECIDE]
    if not places:
        return []
    names = [m.name_in_file for m in places[:SHOWN]] + ["..."] * (len(places) > SHOWN)
    return [
        NewIssue(
            type=IssueType.PROBLEM,
            severity=IssueSeverity.BLOCKING,
            rule=BOUNDARY_UNMATCHED,
            message=(
                f"{len(places)} place(s) are not linked to an HCM boundary yet: {', '.join(names)}. "
                "Pick the right boundary for each, or mark it as not in HCM."
            ),
            dedupe_key=BOUNDARY_UNMATCHED,
            evidence={
                "place_count": len(places),
                "places": [
                    {"boundary_match_id": m.id, "level": m.level, "name_in_file": m.name_in_file}
                    for m in places[:KEPT_IN_EVIDENCE]
                ],
            },
        )
    ]


def _same_boundary(matches: list[BoundaryMatch]) -> list[NewIssue]:
    """Two villages of the files with one HCM code: one of them may be wrong, or be the same village."""
    by_code: dict[str, list[BoundaryMatch]] = defaultdict(list)
    for m in matches:
        if m.level == SETTLEMENT and m.boundary_code:
            by_code[m.boundary_code].append(m)
    shared = {code: same for code, same in sorted(by_code.items()) if len(same) > 1}
    if not shared:
        return []
    names = {m.id: m.name_in_file for m in matches}

    def called(m: BoundaryMatch) -> str:
        # Two of them can have the same name, in different health areas.
        return f"{m.name_in_file} ({names[m.parent_match_id]})" if m.parent_match_id else m.name_in_file

    examples = [
        f"{' and '.join(called(m) for m in same)} = {code}" for code, same in list(shared.items())[:SHOWN]
    ] + ["..."] * (len(shared) > SHOWN)
    ids = sorted(m.id for same in shared.values() for m in same)
    return [
        NewIssue(
            type=IssueType.PROBLEM,
            severity=IssueSeverity.WARNING,
            rule=SAME_BOUNDARY,
            message=(
                f"{len(shared)} HCM boundary(ies) are used by more than one village of the files: "
                f"{'; '.join(examples)}. Check that they are not the same village, or change the match."
            ),
            # Other villages = another finding, also after the user accepted the first one.
            dedupe_key=f"{SAME_BOUNDARY}:{sha256_bytes(' '.join(ids).encode())[:12]}",
            evidence={
                "boundary_count": len(shared),
                "boundaries": [
                    {"boundary_code": code, "boundary_match_ids": [m.id for m in same]}
                    for code, same in list(shared.items())[:KEPT_IN_EVIDENCE]
                ],
            },
        )
    ]
