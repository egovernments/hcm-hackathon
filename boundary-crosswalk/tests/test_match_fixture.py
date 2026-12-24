"""The file project-factory's chain test reads is what /match answers today."""

import json

from tests.match_fixture import PAGE_PATH, PATH, REGENERATE, answer, page_text, text

HELP = (
    f"/match no longer answers what {PATH.name} holds. If the change is meant, run "
    f"`{REGENERATE}` and then project-factory's integratedCampaignMatchChain test, "
    "which reads the same file."
)


def test_the_villages_block_handed_to_project_factory_is_what_match_answers():
    assert json.loads(PATH.read_text()) == answer()["villages"], HELP
    assert PATH.read_text() == text(), HELP  # written by the command, not by hand


def test_the_block_names_the_best_partner_on_each_other_map_with_its_band():
    block = {
        entry["boundaryCode"]: entry["similarVillage"] for entry in json.loads(PATH.read_text())
    }
    assert sorted(block) == ["A01", "A02", "A03", "A04", "A05"]
    assert all(
        set(v) == {"hierarchyType", "boundaryCode", "confidence", "band"}
        for e in block.values()
        for v in e
    )
    assert [(v["hierarchyType"], v["boundaryCode"], v["band"]) for v in block["A04"]] == [
        ("HEALTH", "H04", "same"),
        ("CENSUS", "C04N", "weak"),  # C04S, the other half, is in no entry
    ]
    assert "C04S" not in PATH.read_text() and len(block["A03"]) == 1


def test_the_places_the_block_leaves_out_are_the_ones_match_could_not_pair():
    census = answer()["sides"][2]
    assert census["unmatched"] == ["C09"] and census["notMeasured"] == []
    by_distance = [r for r in answer()["pairs"] if r["basis"] == "distance only"]
    assert [r["similarBoundaryCode"] for r in by_distance] == ["C07"]


def test_the_answer_the_pages_tests_read_is_what_match_answers():
    assert PAGE_PATH.read_text() == page_text(), HELP
