"""FastAPI dependencies: one DB transaction per request, the boundary source, and the caller's user id."""

from __future__ import annotations

from collections.abc import Iterator
from typing import Annotated

from fastapi import Depends, Header, Path, Request
from sqlalchemy.orm import Session, sessionmaker

from app.adapters.db.models import Microplan
from app.adapters.db.session import transaction
from app.adapters.geo import PopulationGrid, RoofSource
from app.adapters.hcm.boundary import BoundarySource
from app.adapters.hcm.tables import HcmData
from app.adapters.llm import LLMProvider
from app.adapters.storage import FileStore
from app.api.schemas import CODE_MAX, CODE_PATTERN
from app.core.config import get_settings
from app.core.errors import NotFoundError
from app.domain.actor import Actor
from app.services.boundary_matching.commands import BoundaryTools
from app.services.mapping.propose import MappingTools
from app.services.microplans.commands import get_microplan


def get_db(request: Request) -> Iterator[Session]:
    """Commits when the route returns normally, rolls back when it raises."""
    factory: sessionmaker[Session] = request.app.state.session_factory
    with transaction(factory) as session:
        yield session


def get_boundaries(request: Request) -> BoundarySource:
    source: BoundarySource = request.app.state.boundaries
    return source


def get_hcm(request: Request) -> HcmData | None:
    """None: this server reads the boundaries from a file, and knows nothing else of HCM."""
    hcm: HcmData | None = request.app.state.hcm
    return hcm


def get_population_grid(request: Request) -> PopulationGrid | None:
    grid: PopulationGrid | None = request.app.state.population_grid
    return grid


def get_roofs(request: Request) -> RoofSource | None:
    roofs: RoofSource | None = request.app.state.roofs
    return roofs


def get_file_store(request: Request) -> FileStore:
    store: FileStore = request.app.state.file_store
    return store


UserIdHeader = Header(alias="X-User-Id", min_length=1, max_length=CODE_MAX, pattern=CODE_PATTERN)


def current_user(user_id: Annotated[str, UserIdHeader]) -> Actor:
    """The HCM user id of the caller (D8: an id, never a name).

    Not authentication: the header is trusted as sent (see SECURITY.md). The pattern keeps it an id
    token, so names or e-mail addresses are refused. TODO(HCM login): take it from the HCM auth token.
    """
    return Actor.user(user_id)


# scope="function": commit before the response is sent. The default commits after it, so a failed commit
# would still have answered 200/201.
Db = Annotated[Session, Depends(get_db, scope="function")]


PlanId = Annotated[str, Path(max_length=CODE_MAX, pattern=CODE_PATTERN)]
SheetId = Annotated[str, Path(max_length=CODE_MAX, pattern=CODE_PATTERN)]


def tenant_plan(microplan_id: PlanId, db: Db) -> Microplan:
    """The plan in the URL, only if it belongs to this server's tenant.

    A plan of another tenant answers 404, like a missing one, so its existence is not revealed.
    """
    plan = get_microplan(db, microplan_id)
    if plan.tenant_id != get_settings().hcm_tenant_id:
        raise NotFoundError(f"microplan {microplan_id!r} not found")
    return plan


def tenant_plan_id(microplan_id: PlanId, request: Request) -> str:
    """The same check in its own short transaction, for routes that then wait for the AI or HCM."""
    factory: sessionmaker[Session] = request.app.state.session_factory
    with transaction(factory) as session:
        return tenant_plan(microplan_id, session).id


def get_mapping_tools(request: Request) -> MappingTools:
    state = request.app.state
    llm: LLMProvider = state.llm
    return MappingTools(
        sessions=state.session_factory, store=state.file_store, settings=get_settings(), llm=llm
    )


def get_boundary_tools(request: Request) -> BoundaryTools:
    state = request.app.state
    return BoundaryTools(sessions=state.session_factory, boundaries=state.boundaries, settings=get_settings())


TenantPlan = Annotated[Microplan, Depends(tenant_plan)]
Boundaries = Annotated[BoundarySource, Depends(get_boundaries)]
Hcm = Annotated[HcmData | None, Depends(get_hcm)]
Grid = Annotated[PopulationGrid | None, Depends(get_population_grid)]
Roofs = Annotated[RoofSource | None, Depends(get_roofs)]
Files = Annotated[FileStore, Depends(get_file_store)]
TenantPlanId = Annotated[str, Depends(tenant_plan_id)]
Tools = Annotated[MappingTools, Depends(get_mapping_tools)]
BoundaryToolsDep = Annotated[BoundaryTools, Depends(get_boundary_tools)]
CurrentUser = Annotated[Actor, Depends(current_user)]
