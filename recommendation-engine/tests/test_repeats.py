"""How the engine counts the days of a problem. Made-up data."""
from conftest import data
from test_flow import DAY, go  # noqa: F401

BOTH = data(given=390, stock=[{"project_id": "p", "product": p, "moved": 100, "wasted": w, "short": 0} for p, w in (("First", 8), ("Second", 9))])
ONE = {**BOTH, "stock": BOTH["stock"][:1]}


def stock(pg, day=DAY):
    rows = pg.execute("SELECT evidence -> 0 -> 'evidence' ->> 'product' AS product, days_in_a_row FROM nba.recommendation WHERE is_current AND rule_id = 'STOCK_WASTAGE' AND day = %s", (day,)).fetchall()
    return {r["product"]: r["days_in_a_row"] for r in rows}


def test_two_products_with_a_stock_problem_are_two_cards_with_their_own_count(go, pg):  # noqa: F811
    go(ONE, "2026-02-13")
    go(BOTH)
    assert stock(pg) == {"First": 2, "Second": 1}


def test_one_missed_run_does_not_make_an_old_problem_new_but_two_do(go, pg):  # noqa: F811
    go(ONE, "2026-02-11"); go(ONE, "2026-02-12")
    go(ONE)                                                     # no list on the 13th
    assert stock(pg) == {"First": 3}
    go(ONE, "2026-02-17")
    assert stock(pg, "2026-02-17") == {"First": 1}
