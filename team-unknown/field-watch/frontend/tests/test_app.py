"""Runs the page in demo mode, and against an address with no engine."""
from pathlib import Path

import pytest
from streamlit.testing.v1 import AppTest

APP = str(Path(__file__).resolve().parents[1] / "app.py")


@pytest.fixture
def demo(monkeypatch):
    monkeypatch.setenv("FIELDWATCH_DEMO", "1")
    return run_app()


def run_app():
    page = AppTest.from_file(APP, default_timeout=30).run()
    assert not page.exception
    return page


def click(page, name):
    next(b for b in page.button if b.label == name).click()
    page.run()
    assert not page.exception


def pick(page, flag_id):
    page.selectbox(key="picked").set_value(flag_id).run()
    assert not page.exception


def buttons(page):
    return [b.label for b in page.button]


def test_demo_is_labelled(demo):
    assert "made up" in demo.warning[0].value and "not results" in demo.warning[0].value
    assert [(m.label, m.value) for m in demo.metric] == [("Open (demo)", "4"), ("High (demo)", "2"), ("Escalated (demo)", "1")]


def test_full_cycle(demo):
    pick(demo, 1)
    assert buttons(demo) == ["Refresh", "Start review", "Dismiss"]
    click(demo, "Start review")
    click(demo, "Confirm")
    click(demo, "Save: Confirm")
    assert "missing" in demo.error[0].value
    demo.text_area[0].set_value("Entered together")
    click(demo, "Save: Confirm")
    click(demo, "Record action")
    demo.selectbox(key="1_RECORD_ACTION_type").set_value("CALL")
    click(demo, "Save: Record action")
    click(demo, "Close")
    demo.text_area[0].set_value("Done")
    click(demo, "Save: Close")
    assert "Closed" in demo.success[0].value
    assert demo.session_state.flag["status"] == "CLOSED"
    assert buttons(demo) == ["Refresh"]


def test_dismiss(demo):
    pick(demo, 3)
    click(demo, "Dismiss")
    demo.selectbox(key="3_DISMISS_reason").set_value("APPROVED_HOURS")
    demo.text_area[0].set_value("Agreed")
    click(demo, "Save: Dismiss")
    assert demo.session_state.flag["trail"][-1]["reason_code"] == "APPROVED_HOURS"


def test_stale_flag_is_reloaded_not_overwritten(demo):
    pick(demo, 1)
    demo.session_state.client.transition(1, "START_REVIEW", 1)  # someone else
    click(demo, "Dismiss")
    demo.selectbox(key="1_DISMISS_reason").set_value("OTHER")
    demo.text_area[0].set_value("x")
    click(demo, "Save: Dismiss")
    assert any("not saved" in w.value for w in demo.warning)
    assert demo.session_state.flag["status"] == "IN_REVIEW" and demo.session_state.flag["row_version"] == 2


def test_filters_and_switching_flags(demo):
    demo.selectbox(key="area_filter").set_value("demo-district/block-b/").run()
    assert list(demo.dataframe[0].value["Flag"]) == [3, 4]
    for flag_id in (3, 4, 3):
        pick(demo, flag_id)
        assert demo.session_state.flag["id"] == flag_id
    demo.multiselect(key="status_filter").set_value(["CLOSED"]).run()
    assert not demo.exception and demo.session_state.flag["id"] == 3


def test_stopped_engine_shows_an_error_and_never_demo_flags(monkeypatch):
    monkeypatch.delenv("FIELDWATCH_DEMO", raising=False)
    monkeypatch.setenv("FIELDWATCH_API_URL", "http://127.0.0.1:9")
    monkeypatch.setenv("FIELDWATCH_ACCESS_TOKEN", "made-up-test-value")
    page = run_app()
    assert "Could not reach the engine" in page.error[0].value
    assert not page.metric and not page.dataframe
