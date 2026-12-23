"""The command of the daily job: its days, its one limit for AI calls, and wrong arguments."""
import pytest

from engine import facts, run

FILE = ["--rules", "mdms/rules/azt-default.json"]


@pytest.fixture
def command(pg, monkeypatch):
    days = []

    def run_day(source, results, rules, rules_source, day, as_of, model, facilities, budget, client, ai_top):
        days.append((day, as_of, rules_source, facilities, budget[0], ai_top))
        budget[0] -= 2                              # as if two calls were made on this day
    monkeypatch.setattr(run, "run_day", run_day); monkeypatch.setattr(facts, "ClickHouse", lambda: None); monkeypatch.delenv("NBA_CAMPAIGN", raising=False)
    monkeypatch.setattr(run.ruleset, "from_file", lambda f: {"file": f})

    def go(*args):
        days.clear()
        monkeypatch.setattr("sys.argv", ["run", *args])
        run.main()
        return days
    return go


def test_each_day_is_made_once_and_all_days_share_the_ai_limit(command):
    got = command(*FILE, "--from", "2026-02-27", "--to", "2026-03-01", "--as-of-time", "18:00", "--ai-model", "claude-opus-5-6", "--ai-facility", "F", "--ai-top", "4", "--max-calls", "5")
    assert [d[:2] for d in got] == [("2026-02-27", "2026-02-27 18:00:00"), ("2026-02-28", "2026-02-28 18:00:00"), ("2026-03-01", "2026-03-01 18:00:00")]
    assert [d[4] for d in got] == [5, 3, 1] and got[0][2:4] == ("file", {"F"}) and got[0][5] == 4


@pytest.mark.parametrize("args,why", [((), "--campaign"), ((*FILE, "--learn-model", "claude-opus-5-6"), "--learn-model needs the rules in MDMS")])
def test_wrong_arguments_stop_before_any_work(command, args, why):
    with pytest.raises(SystemExit, match=why):
        command("--from", "2026-02-14", "--to", "2026-02-14", *args)
