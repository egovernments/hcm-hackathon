"""Who did something. Every command takes an :class:`Actor` and writes it into ``change_log``.

D8: an actor is an id, never a name. ``user`` ids are HCM user ids; ``agent`` is the AI; ``system`` is
the engine itself; ``field`` is whoever has the link of one health area (Ch 14), known by the id of that area.
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum


class ActorType(StrEnum):
    USER = "user"
    AGENT = "agent"
    SYSTEM = "system"
    FIELD = "field"


@dataclass(frozen=True)
class Actor:
    type: ActorType
    id: str

    @classmethod
    def user(cls, user_id: str) -> Actor:
        return cls(ActorType.USER, user_id)

    @classmethod
    def agent(cls) -> Actor:
        return cls(ActorType.AGENT, "claude")

    @classmethod
    def field(cls, collection_area_id: str) -> Actor:
        return cls(ActorType.FIELD, collection_area_id)

    @classmethod
    def system(cls) -> Actor:
        return cls(ActorType.SYSTEM, "engine")
