"""Ask about a plan in plain language (Ch 15)."""

from __future__ import annotations

from fastapi import APIRouter, Request

from app.api.deps import CurrentUser, TenantPlanId
from app.api.schemas import Ask, AssistantOut
from app.services.assistant.agent import ShownChange, Turn, ask

router = APIRouter(prefix="/microplans/{microplan_id}", tags=["assistant"])


@router.post("/ask", response_model=AssistantOut)
def ask_the_assistant(plan_id: TenantPlanId, body: Ask, request: Request, _: CurrentUser) -> AssistantOut:
    """Answer a question, or work out a change. Stores nothing.

    ``proposals`` are changes the user can make with ``POST /rates/apply``. ``by_ai: false``: the AI is not
    available, and the code answered alone.
    """
    state = request.app.state
    before = [
        Turn(t.question, t.answer, [ShownChange(c.what, c.state) for c in t.changes]) for t in body.before
    ]
    return AssistantOut.model_validate(ask(state.session_factory, state.llm, plan_id, body.question, before))
