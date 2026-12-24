import os

# Must be set before `app.config` is imported anywhere, so tests never create or touch a file database.
os.environ["DB_PATH"] = ":memory:"
# The existing tests rebuild the synthetic day by calling Replay.reset() on throwaway in-memory databases, which now needs the
# demo-reset permission. Tests of the refusal itself switch it off explicitly (tests/test_startup_safety.py).
os.environ["NIRAMAYA_ALLOW_DEMO_RESET"] = "1"
# The existing page tests are about the legacy static/ page; a locally built web/dist must not replace it under them.
os.environ.setdefault("NIRAMAYA_UI_DIST", os.path.join(os.path.dirname(__file__), "no-ui-build-here"))
# A real totals file on this machine must never be read by the tests.
os.environ["NIRAMAYA_HCM_SNAPSHOT"] = os.path.join(os.path.dirname(__file__), "no-hcm-file-here.json")
