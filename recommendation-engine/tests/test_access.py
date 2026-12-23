"""The same rule as the DIGIT gateway: the exact API and the exact role, from the list in MDMS."""
import pytest

from engine import access

ME = "HEALTH_FACILITY_SUPERVISOR"


@pytest.fixture
def ask(monkeypatch):
    """MDMS as it answers: the number of an API is a number in one list and text in the other."""
    monkeypatch.setattr(access, "SEEN", {})

    def ask(path, MdmsCriteria):
        module = MdmsCriteria["moduleDetails"][0]
        ask.filters.append(module["masterDetails"][0]["filter"])
        return {"MdmsRes": {module["moduleName"]: ask.lists.get(module["moduleName"], {})}}
    ask.filters, ask.lists = [], {}
    return ask


def lists(actions, roles):
    return {"ACCESSCONTROL-ACTIONS-TEST": {"actions-test": [{"id": i, "url": u} for i, u in actions]}, "ACCESSCONTROL-ROLEACTIONS": {"roleactions": [{"actionid": str(i), "rolecode": r} for i, r in roles]}}


def test_before_our_apis_are_in_the_list_only_the_facility_supervisor_may_call_them(ask):
    assert access.roles(ask, "kb") == {api: {ME} for api in access.APIS} and len(ask.filters) == 1


def test_the_list_decides_for_each_api(ask):
    ask.lists = lists([(9001, access.SEARCH), (9002, access.DECIDE)], [(9001, ME), (9001, "DISTRICT_SUPERVISOR")])
    assert access.roles(ask, "kb") == {access.SEARCH: {ME, "DISTRICT_SUPERVISOR"}, access.DECIDE: set(), access.SUGGEST: {ME}}      # listed without a role: nobody
    assert ask.filters == [f"[?(@.url in {list(access.APIS)})]", "[?(@.actionid in [9001, '9001', 9002, '9002'])]"]


def test_a_change_in_the_list_counts_after_five_minutes(ask, monkeypatch):
    now = [1000.0]
    monkeypatch.setattr(access.time, "monotonic", lambda: now[0])
    access.roles(ask, "kb")
    ask.lists = lists([(9001, access.SEARCH)], [])
    now[0] += 299
    assert access.roles(ask, "kb")[access.SEARCH] == {ME}
    now[0] += 2
    assert access.roles(ask, "kb")[access.SEARCH] == set()
