"""The page of the person in the field (Ch 14.6). Their link is the only key: no user, no password.

The token comes in a header and not in the address, so that it does not end up in the logs of a server.
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Header

from app.api.collect_schemas import FillOut, NotMine, SaveAnswers, SavedOut
from app.api.deps import Boundaries, Db, Hcm
from app.core.config import get_settings
from app.services.collecting.fill import fill_view, not_my_area, save_draft, submit

router = APIRouter(prefix="/fill", tags=["field"])
Token = Annotated[str, Header(alias="X-Fill-Token", max_length=200)]


@router.get("", response_model=FillOut)
def open_form(token: Token, db: Db, boundaries: Boundaries, hcm: Hcm) -> FillOut:
    """The form of one health area with what was filled in so far. 404: the link does not work (any more)."""
    return FillOut.from_view(fill_view(db, get_settings(), token, boundaries, hcm))


@router.put("", response_model=SavedOut)
def save(token: Token, body: SaveAnswers, db: Db) -> SavedOut:
    """Keep a half-filled form. 409: it was changed somewhere else since this copy was loaded."""
    number = save_draft(db, get_settings(), token, body.answers, save_number=body.save_number)
    return SavedOut(save_number=number)


@router.post("/submit", response_model=FillOut)
def send(token: Token, body: SaveAnswers, db: Db, boundaries: Boundaries, hcm: Hcm) -> FillOut:
    """422 says what is still missing or wrong; nothing is sent then."""
    settings = get_settings()
    submit(db, settings, token, body.answers, save_number=body.save_number, boundaries=boundaries)
    return FillOut.from_view(fill_view(db, settings, token, boundaries, hcm))


@router.post("/not-mine", status_code=204)
def not_mine(token: Token, body: NotMine, db: Db) -> None:
    """The planner finds somebody else. The link ends."""
    not_my_area(db, get_settings(), token, note=body.note)
