"""Better places for sites and camps: as many people as possible within reach (docs/database.md, Ch 10.9).

A village is served by one site, so a set of sites is worth, for every village, the most people that one of
them reaches. First what costs nothing (another site that is there already, a camp that can move), then extra
camps for what is left. Distances are straight lines; how many people a site can handle is not considered.
"""

from __future__ import annotations

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass
from itertools import combinations

import numpy as np
from numpy.typing import NDArray

from app.services.buildings.flat import Index, Metres, nearest
from app.services.buildings.gaps import SAME_PLACE_M, Group
from app.services.buildings.owners import Owners
from app.services.buildings.picture import Picture, Site, Village

People = NDArray[np.float64]  # one row per village; if it has columns, one per place

TRIED = 30  # places, when two camps are exchanged at once
WORTH_IT = 0.1  # a village does not change its site for fewer than this share of its people


@dataclass(frozen=True)
class Spot:
    """Where a camp could be: in a village of the plan or among buildings that belong to nobody."""

    at: Metres
    inside: Village | Group


@dataclass(frozen=True)
class Closer:
    """A site that is there already reaches more of the village."""

    village: Village
    site: Site
    now: float
    then: float


@dataclass(frozen=True)
class Move:
    """A temporary camp that would reach more people somewhere else."""

    site: Site
    to: Spot
    now: float
    then: float


@dataclass(frozen=True)
class Camp:
    """An extra one."""

    area_id: str
    spot: Spot
    gain: float  # people in reach that were not before
    serves: list[tuple[Village, float]]  # with the people it reaches there


@dataclass(frozen=True)
class Advice:
    people: float  # of the villages we can judge
    in_reach: float  # of them, today
    improved: float  # after all of ``closer`` and ``moves``
    closer: list[Closer]
    moves: list[Move]
    steps: list[list[Camp]]  # the best 0, 1, 2 ... extra camps


@dataclass(frozen=True)
class Refused:
    """What the user has said no to."""

    camps: Metres  # places
    no_camp_for: Collection[str]  # villages: another spot for the same ones is the same question
    closer: Collection[tuple[str, str]]  # village, site
    moves: Collection[str]  # sites


# ---------------------------------------------------------------- the choice, only numbers
def choose(gains: People, most: int) -> list[list[int]]:
    """The best 0, 1, ... ``most`` columns: the most that one of them gives, summed over the rows.

    Trying every combination takes too long. Always take the next best one, then exchange one or two as long
    as that helps. With single ones only it can stay 12% below the best; with pairs it nearly always is the
    best.
    """
    chosen: list[int] = []
    result: list[list[int]] = [[]]
    for _ in range(min(most, gains.shape[1])):
        best = _best_of(gains, chosen)
        value = np.maximum(gains, best[:, None]).sum(axis=0)
        if value.max() <= best.sum():
            break  # nothing left to win
        chosen = _exchange(gains, [*chosen, int(np.argmax(value))])
        result.append(chosen)
    return result


def _best_of(gains: People, columns: Sequence[int]) -> People:
    best: People = gains[:, list(columns)].max(axis=1, initial=0)
    return best


def _exchange(gains: People, chosen: list[int]) -> list[int]:
    """Until no other place for one or two of them is better."""
    value = float(_best_of(gains, chosen).sum())
    while True:
        better = _better(gains, chosen, value)
        if better is None:
            return chosen
        chosen, value = better


def _better(gains: People, chosen: list[int], value: float) -> tuple[list[int], float] | None:
    for size in (1, 2):
        for gone in combinations(chosen, size):
            others = [c for c in chosen if c not in gone]
            rest = _best_of(gains, others)
            alone = np.maximum(gains, rest[:, None]).sum(axis=0)
            # Of two, the first one is among the best on its own; the second one can be any.
            firsts = [[int(c)] for c in np.argsort(-alone)[:TRIED]] if size > 1 else [[]]
            for first in firsts:
                values = np.maximum(gains, np.maximum(rest, _best_of(gains, first))[:, None]).sum(axis=0)
                column = int(np.argmax(values))
                if values[column] > value + 1e-6:
                    return [*others, *first, column], float(values[column])
    return None


def share_out(values: Sequence[Sequence[float]], most: int) -> list[list[int]]:
    """``values``: per area, what its best 0, 1, ... camps give. Returns per total how many each area gets."""
    best, counts = np.zeros(most + 1), [[0] * len(values) for _ in range(most + 1)]
    for area, own in enumerate(values):
        before, shared = best.copy(), [list(c) for c in counts]
        for total in range(1, most + 1):
            for extra in range(1, min(total, len(own) - 1) + 1):
                value = before[total - extra] + own[extra]
                if value > best[total] + 1e-6:
                    best[total] = value
                    counts[total] = [*shared[total - extra][:area], extra, *([0] * (len(values) - area - 1))]
    return counts


# ---------------------------------------------------------------- the plan
@dataclass(frozen=True)
class _Homes:
    """Where the people live: every building has the same share of its village."""

    points: Metres
    village: Index
    people: People  # per point

    def reached(self, villages: Index, places: Metres, metres: float) -> People:
        """People of each village within this distance of each place."""
        row = np.full(int(self.village.max(initial=-1)) + 1, -1)
        row[villages] = np.arange(len(villages))
        ours = np.flatnonzero(row[self.village] >= 0)
        ours = ours[np.argsort(self.points[ours, 0])]
        points, rows, people = self.points[ours], row[self.village[ours]], self.people[ours]
        result = np.zeros((len(villages), len(places)))
        for column, place in enumerate(places):
            first, stop = np.searchsorted(points[:, 0], [place[0] - metres, place[0] + metres])
            near = slice(first, stop + 1)
            inside = np.hypot(*(points[near] - place).T) <= metres
            result[:, column] = np.bincount(
                rows[near][inside], weights=people[near][inside], minlength=len(villages)
            )
        return result


def _homes(picture: Picture, owners: Owners, middles: Metres) -> _Homes:
    """A village without buildings is one point."""
    in_plan = np.flatnonzero((owners.number >= 0) & (owners.number < len(picture.villages)))
    count = np.bincount(owners.number[in_plan], minlength=len(picture.villages))
    empty = np.flatnonzero((count == 0) & ~np.isnan(middles[:, 0]))
    village = np.concatenate([owners.number[in_plan], empty])
    people = np.array([v.people for v in picture.villages], float) / np.maximum(count, 1)
    return _Homes(np.vstack([picture.roofs_at[in_plan], middles[empty]]), village, people[village])


def advise(
    picture: Picture,
    owners: Owners,
    *,
    middles: Metres,
    groups: list[Group],
    reach_km: Mapping[str, float],
    refused: Refused,
    extra: int,
    worth_moving: float,
) -> Advice:
    """``extra``: at most this many new camps. ``worth_moving``: people a camp must win by moving."""
    homes = _homes(picture, owners, middles)
    areas = []
    for area_id in sorted({v.area_id for v in picture.villages}):
        numbers = [
            n
            for n, v in enumerate(picture.villages)
            if v.area_id == area_id and picture.sites[v.site_id].at and not np.isnan(middles[n, 0])
        ]
        if numbers:  # the people of the others may be in reach already; nobody knows
            area = _Area(picture, homes, area_id, np.array(numbers), reach_km[area_id] * 1000)
            area.use_other_sites(refused)
            spots = _spots(picture, area_id, middles, groups, refused)
            area.move_camps(spots, refused, worth_moving)
            area.add_camps(spots, refused, extra)
            areas.append(area)
    shares = share_out([a.values for a in areas], extra)
    steps = [
        [camp for area, count in zip(areas, shared, strict=True) for camp in area.camps(count)]
        for total, shared in enumerate(shares)
        if sum(shared) == total  # else fewer are as good
    ]
    return Advice(
        people=sum(a.people.sum() for a in areas),
        in_reach=sum(a.today for a in areas),
        improved=sum(a.reached.sum() for a in areas),
        closer=[c for a in areas for c in a.closer],
        moves=[m for a in areas for m in a.moves],
        steps=[sorted(camps, key=lambda c: -c.gain) for camps in steps],
    )


def _spots(
    picture: Picture, area_id: str, middles: Metres, groups: list[Group], refused: Refused
) -> list[Spot]:
    villages = [Spot(middles[n], v) for n, v in enumerate(picture.villages) if v.area_id == area_id]
    spots = [*villages, *(Spot(g.at, g) for g in groups if g.area_id == area_id)]
    spots = [s for s in spots if not np.isnan(s.at[0])]
    if not spots or not len(refused.camps):
        return spots
    near = nearest(np.array([s.at for s in spots]), refused.camps, SAME_PLACE_M)
    return [s for s, no in zip(spots, near, strict=True) if no < 0]


class _Area:
    """One health area: a village is never sent to a site in another one."""

    def __init__(self, picture: Picture, homes: _Homes, area_id: str, numbers: Index, metres: float) -> None:
        self._picture, self._homes, self._metres = picture, homes, metres
        self.area_id, self._numbers = area_id, numbers
        self.villages = [picture.villages[n] for n in numbers]
        self.people: People = np.array([v.people for v in self.villages], float)
        used = {v.site_id for v in self.villages}
        self._sites = [s for s in picture.sites.values() if s.at and (s.area_id == area_id or s.id in used)]
        self._by_site = self._reached(picture.flat.metres([s.at for s in self._sites]))
        number_of = {s.id: n for n, s in enumerate(self._sites)}
        self._site_of = np.array([number_of[v.site_id] for v in self.villages])
        self.reached: People = self._by_site[np.arange(len(numbers)), self._site_of]
        self.today = float(self.reached.sum())
        self.closer: list[Closer] = []
        self.moves: list[Move] = []
        self.values = [0.0]
        self._chosen: list[list[int]] = [[]]

    def _reached(self, places: Metres) -> People:
        return self._homes.reached(self._numbers, places, self._metres)

    def _worth_it(self, then: People) -> People:
        """What each village wins; nothing if it is too little to change the site for."""
        gains = then - self.reached[:, None]
        gains[gains < np.maximum(WORTH_IT * self.people, 1)[:, None]] = 0
        return gains

    def use_other_sites(self, refused: Refused) -> None:
        gains = self._worth_it(self._by_site)
        for column, site in enumerate(self._sites):
            for row, village in enumerate(self.villages):
                if site.area_id != self.area_id or (village.id, site.id) in refused.closer:
                    gains[row, column] = 0
        for row in np.flatnonzero(gains.max(axis=1, initial=0) > 0).tolist():
            column = int(np.argmax(gains[row]))
            now, then = float(self.reached[row]), float(self._by_site[row, column])
            self.closer.append(Closer(self.villages[row], self._sites[column], now, then))
            self._site_of[row], self.reached[row] = column, then

    def move_camps(self, spots: list[Spot], refused: Refused, worth_moving: float) -> None:
        """Only the villages it serves count: the others do not depend on it."""
        temporary = [n for n, s in enumerate(self._sites) if s.is_temporary and s.id not in refused.moves]
        if not temporary or not spots:
            return
        by_spot = self._reached(np.array([s.at for s in spots]))
        for number in temporary:
            rows = np.flatnonzero(self._site_of == number)
            then, now = by_spot[rows].sum(axis=0), float(self.reached[rows].sum())
            column = int(np.argmax(then))
            if then[column] - now >= worth_moving:
                self.moves.append(Move(self._sites[number], spots[column], now, float(then[column])))
                self.reached[rows] = by_spot[rows, column]

    def add_camps(self, spots: list[Spot], refused: Refused, extra: int) -> None:
        self._spots = spots
        places = np.array([s.at for s in spots]).reshape(-1, 2)
        self._gains = self._worth_it(self._reached(places))
        self._gains[[v.id in refused.no_camp_for for v in self.villages]] = 0
        self._chosen = choose(self._gains, extra)
        self.values = [float(_best_of(self._gains, chosen).sum()) for chosen in self._chosen]

    def camps(self, count: int) -> list[Camp]:
        """The best ``count`` of them, each with the villages it is the best one for."""
        chosen = self._chosen[count]
        if not chosen:
            return []
        gains = self._gains[:, chosen]
        best = np.where(gains.max(axis=1) > 0, gains.argmax(axis=1), -1)
        return [
            Camp(
                area_id=self.area_id,
                spot=self._spots[column],
                gain=float(gains[best == n, n].sum()),
                serves=[
                    (self.villages[row], float(self.reached[row] + gains[row, n]))
                    for row in np.flatnonzero(best == n)
                ],
            )
            for n, column in enumerate(chosen)
        ]
