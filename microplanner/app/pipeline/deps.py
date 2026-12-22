"""Dependencies injected into nodes (ports). Tests pass fakes; the app passes real adapters."""

from __future__ import annotations

from dataclasses import dataclass, field

from app.adapters.hcm.boundary import BoundarySource
from app.adapters.llm.base import LLMProvider
from app.core.config import Settings, get_settings
from app.domain.profile import Profile, load_profile


@dataclass(frozen=True)
class Deps:
    llm: LLMProvider | None
    boundaries: BoundarySource
    settings: Settings = field(default_factory=get_settings)

    def profile(self, profile_id: str) -> Profile:
        return load_profile(profile_id)
