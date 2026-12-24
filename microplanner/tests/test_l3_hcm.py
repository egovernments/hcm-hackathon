"""The HCM boundary adapter against canned HTTP answers, shaped like the real services."""

from __future__ import annotations

import json
from collections.abc import Callable
from typing import Any

import httpx
import pytest
from pydantic import SecretStr

from app.adapters.hcm.boundary import HcmBoundarySource, HcmResponseError
from app.core.config import Settings

TREE = {
    "TenantBoundary": [
        {
            "tenantId": "kb",
            "hierarchyType": "HEALTH ADMIN",
            "boundary": [
                {
                    "id": "1",
                    "code": "D",
                    "boundaryType": "District",
                    "children": [{"id": "2", "code": "V", "boundaryType": "Village", "children": []}],
                }
            ],
        }
    ]
}
NAMES = {"messages": [{"code": "D", "message": "Test District", "module": "x", "locale": "en_IN"}]}
TYPES = [  # not in order on purpose
    {"boundaryType": "Village", "parentBoundaryType": "District", "active": True},
    {"boundaryType": "District", "parentBoundaryType": None, "active": True},
]


class Hcm:
    """Answers by path, and remembers what it was asked."""

    def __init__(self, **answers: Any) -> None:
        self.answers = {
            HcmBoundarySource.RELATIONS: TREE,
            HcmBoundarySource.NAMES: NAMES,
            HcmBoundarySource.HIERARCHY: {"BoundaryHierarchy": [{"boundaryHierarchy": TYPES}]},
        } | answers
        self.requests: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        answer = self.answers[request.url.path.removeprefix("/")]
        return answer if isinstance(answer, httpx.Response) else httpx.Response(200, json=answer)

    def paths(self) -> list[str]:
        return [r.url.path.removeprefix("/") for r in self.requests]


TOKEN = SecretStr("t0k")


@pytest.fixture
def source() -> Callable[..., HcmBoundarySource]:
    def make(hcm: Hcm, **settings: Any) -> HcmBoundarySource:
        client = httpx.Client(base_url="http://hcm/", transport=httpx.MockTransport(hcm))
        chosen = Settings(_env_file=None, hcm_hierarchy_type="HEALTH ADMIN", hcm_auth_token=TOKEN, **settings)
        return HcmBoundarySource(chosen, client)

    return make


def test_tree_with_names(source: Callable[..., HcmBoundarySource]) -> None:
    hcm = Hcm()
    nodes = source(hcm).descendants("D")
    assert [(n.code, n.name, n.level, n.parent_code, n.is_leaf) for n in nodes] == [
        ("D", "Test District", "District", None, False),
        ("V", "V", "Village", "D", True),  # no name in HCM: the code is shown
    ]
    tree, names = hcm.requests
    assert dict(tree.url.params) == {
        "tenantId": "kb",
        "hierarchyType": "HEALTH ADMIN",
        "codes": "D",
        "includeChildren": "true",
    }
    assert dict(names.url.params) == {
        "tenantId": "kb",
        "locale": "en_IN",
        "module": "hcm-boundary-health_admin",
    }
    assert all(json.loads(r.content)["RequestInfo"] == {"authToken": "t0k"} for r in hcm.requests)


def test_the_token_is_never_printed() -> None:
    assert "t0k" not in repr(Settings(_env_file=None, hcm_auth_token=TOKEN))


def test_levels_from_the_top_down(source: Callable[..., HcmBoundarySource]) -> None:
    hcm = Hcm()
    assert source(hcm).levels() == ["District", "Village"]
    assert json.loads(hcm.requests[0].content)["BoundaryTypeHierarchySearchCriteria"] == {
        "tenantId": "kb",
        "hierarchyType": "HEALTH ADMIN",
    }


def test_levels_that_go_in_circles_do_not_hang(source: Callable[..., HcmBoundarySource]) -> None:
    types = [
        {"boundaryType": "A"},
        {"boundaryType": "B", "parentBoundaryType": "C"},
        {"boundaryType": "C", "parentBoundaryType": "B"},
    ]
    answer = {HcmBoundarySource.HIERARCHY: {"BoundaryHierarchy": [{"boundaryHierarchy": types}]}}
    assert source(Hcm(**answer)).levels() == ["A"]


def test_answers_are_kept_for_a_while(source: Callable[..., HcmBoundarySource]) -> None:
    hcm = Hcm()
    boundaries = source(hcm)
    boundaries.descendants("D")
    boundaries.descendants("D")
    assert boundaries.node("D") is not None
    assert len(hcm.requests) == 2  # tree and names, once
    boundaries.descendants("D", fresh=True)
    assert len(hcm.requests) == 4

    hcm = Hcm()
    boundaries = source(hcm, hcm_cache_seconds=0)
    boundaries.levels()
    boundaries.levels()
    assert len(hcm.requests) == 2


def test_unknown_boundary(source: Callable[..., HcmBoundarySource]) -> None:
    answers: list[dict[str, Any]] = [{"TenantBoundary": []}, {"TenantBoundary": [{"boundary": []}]}, {}]
    for nothing in answers:
        hcm = Hcm(**{HcmBoundarySource.RELATIONS: nothing})
        assert source(hcm).node("X") is None
        assert hcm.paths() == [HcmBoundarySource.RELATIONS]  # no need for names


@pytest.mark.parametrize(
    "answer",
    [
        httpx.Response(200, text="<html>login</html>"),
        {"TenantBoundary": [{"boundary": [{"boundaryType": "District"}]}]},  # no code
    ],
)
def test_unexpected_answers(source: Callable[..., HcmBoundarySource], answer: Any) -> None:
    with pytest.raises(HcmResponseError) as caught:
        source(Hcm(**{HcmBoundarySource.RELATIONS: answer})).descendants("D")
    assert "login" not in str(caught.value)


def test_errors_are_not_kept(source: Callable[..., HcmBoundarySource]) -> None:
    hcm = Hcm(**{HcmBoundarySource.NAMES: httpx.Response(500)})
    boundaries = source(hcm)
    with pytest.raises(httpx.HTTPStatusError):  # matching with codes instead of names would find nothing
        boundaries.descendants("D")
    hcm.answers[HcmBoundarySource.NAMES] = NAMES
    assert boundaries.descendants("D")[0].name == "Test District"
