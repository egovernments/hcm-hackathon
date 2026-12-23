"""Who did something. Every command takes an :class:`Actor` and writes it into ``change_log``.

D8: an actor is an id, never a name. ``user`` ids are HCM user ids; ``agent`` is the AI; ``system`` is
the engine itself.
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum


class ActorType(StrEnum):
    USER = "user"
    AGENT = "agent"
    SYSTEM = "system"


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
    def system(cls) -> Actor:
        return cls(ActorType.SYSTEM, "engine")
