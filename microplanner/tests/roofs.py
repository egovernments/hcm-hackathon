"""Invented roofs, and a server that has them."""

from __future__ import annotations

from collections.abc import Iterator
from math import cos, radians

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.adapters.geo import Box, Roof
from tests.shapes import KM

Position = tuple[float, float]


def at(place: Position, north_km: float = 0, east_km: float = 0) -> Position:
    """The position this far from another one."""
    return place[0] + north_km * KM, place[1] + east_km * KM / cos(radians(place[0]))


def cluster(place: Position, count: int, *, step_km: float = 0.03) -> list[Roof]:
    """Roofs in a line to the east, the first one at the place itself."""
    return [Roof(*at(place, east_km=n * step_km), 40.0, 0.9) for n in range(count)]


class RoofList:
    """Stands for the file on the server."""

    year, sha256 = 2023, "0" * 64

    def __init__(self, *groups: list[Roof]) -> None:
        self.roofs = [roof for group in groups for roof in group]

    def inside(self, box: Box) -> Iterator[Roof]:
        return (r for r in self.roofs if (r.latitude, r.longitude) in box)


def use_roofs(client: TestClient, *groups: list[Roof]) -> None:
    app = client.app
    assert isinstance(app, FastAPI)
    app.state.roofs = RoofList(*groups)
