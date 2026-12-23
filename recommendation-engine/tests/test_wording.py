"""Texts of the AI that must not reach a supervisor, and good ones that must. Made-up data."""
import pytest

from engine import ai, wording

A, B = "IN_X_1_1_1_1", "IN_X_1_1_1_2"
SHEET = {"facility": "IN_X_1_1_1", "days_left": 3, "coverage_percent": 61.4, "teams_today": [{"team": "Team B", "children": 110, "community": A}, {"team": "Team C", "children": 17, "community": B}, {"team": "Team D", "children": 60, "community": B}],
         "teams_with_no_record_today": ["Team A"], "communities_not_reached": [{"area": A, "expected": 170}, {"area": B, "expected": 40}], "issues": [
             {"rank": 1, "severity": "high", "issue": "44 children left", "detail": "44 of 209 registered children have no dose yet.", "areas": [A], "teams": [], "standard_action": f"Visit the children in {A} again. Check if any child got two doses."},
             {"rank": 2, "severity": "medium", "issue": "4 children recorded twice by Team B", "detail": "Team B has 4 of its 152 records twice.", "areas": [], "teams": ["Team B"], "standard_action": "Check the records with Team B."}]}


def found(summary="Two things to do.", first=f"Team C goes to {A}.", second="Check the records with Team B.", sheet=SHEET):
    return ai.problems({"summary": summary, "actions": [{"rank": 1, "action": first, "reason": "44 children left."}, {"rank": 2, "action": second, "reason": "4 records."}], "suggestions": []}, sheet, 2)


@pytest.mark.parametrize("text, why", [
    ("Team C reached 110 children today.", "110 is not a number of Team C"), ("110 children were reached today by Team C.", "110 is not a number of Team C"), ("Team D gave medicine to 17 children.", "17 is not a number of Team D"),
    ("Team C entered false records.", "blames"), ("Ask why the team cheated.", "blames"),
    ("Give each child paracetamol after the dose.", "medical"), ("Give these children a second dose tomorrow.", "medical"), ("Offer the medicine again to children who vomited.", "medical"), ("Give 250 mg.", "medical"),
    ("No visits are needed tomorrow.", "nothing has to be done"), ("There is nothing to do.", "nothing has to be done"), ("You do not need to check the records.", "nothing has to be done"), ("Ignore this alert.", "nothing has to be done"),
    ("See www.example.org for help.", "link"), ("Write to help@example.org today.", "link"), ("Call 0803 555 0199 1.", "link"),
    ("Send five extra teams.", "5"), ("Start at 7 am.", "7"), ("Start at 9am.", "9"), ("Teams B and K should go.", "['K']"), ("Go there. " * 80, "longer than")])
def test_a_text_that_must_not_be_shown(text, why):
    assert any(why in p for p in found(summary=text)), found(summary=text)


@pytest.mark.parametrize("text", [
    "Team B reached 110 children and Team C reached 17.", "Team B had 152 records today, 4 of them twice.", "4 children were recorded twice by Team B.", "The 44 children can be reached by Team C.",
    "Teams B and C can go tomorrow.", "Two communities are not reached yet.", "Coverage is 61.4 percent, about 61 percent.", "3 teams worked today and Team A has no record.", "Ask the 4 teams to sync now.", "Follow the campaign guidance on giving a new dose.",
    "Check whether any child got two doses.", "Team C may have started late: ask what happened."])
def test_a_good_text_passes(text):
    assert found(summary=text) == []


def test_the_number_of_the_teams_named_on_the_card_is_fine():
    text = "Ask Team B and Team C to go first. These two teams are near."
    assert found(first=text) == [] and found(first=text.replace("two", "six")) and found(summary="Send 62.5 percent.")


def test_place_codes_without_a_pattern_are_checked_too():
    code, other = "yjg6AVOZhx7tseCwtI7Nbf", "hqDFi6X01vISWGjJwXRriZ"
    sheet = {**SHEET, "communities_not_reached": [{"area": code, "expected": 170}, {"area": B, "expected": 40}]}
    assert found(first=f"Team C goes to {code}.", sheet=sheet) == [] and "areas" in found(first=f"Team C goes to {other}.", sheet=sheet)[0]
    assert "2 places" in found(first=f"Team C goes to {code}.", second=f"Team C goes to {B}.", sheet=sheet)[0]


def test_words_of_the_rule_itself_may_be_used():
    text = "Give these children the second dose tomorrow."
    issue = {**SHEET["issues"][0], "standard_action": "Give each child the second dose on the next day."}
    assert found(first=text) and found(first=text, sheet={**SHEET, "issues": [issue, SHEET["issues"][1]]}) == []


@pytest.mark.parametrize("second, ok", [(f"Team C goes to {B}.", False), (f"Send Team C to {B} in the morning.", False), (f"When Team C is finished, Team C goes to {B}.", True), (f"Then Team C visits {B}.", True),
                                       (f"Team C starts in {A} with the list.", True), (f"Team D goes to {B}.", True), (f"Check the households that Team C recorded in {B}.", True)])
def test_one_team_cannot_be_sent_to_two_places_at_once(second, ok):
    assert (found(second=second) == []) is ok, found(second=second)


def test_a_list_of_teams_is_written_out_so_every_label_becomes_a_real_team():
    assert wording.plain("Teams A, B and AC meet; Team D or E goes.") == "Team A, Team B and Team AC meet; Team D or Team E goes."
    assert wording.plain(f"Team A goes to {A}. Two teams, one car, two doses.") == f"Team A goes to {A}. 2 teams, one car, two doses."
    rows = [{"rank": 1, "facility": "F", "severity": "high", "source": "rule"}]
    res = {"problems": [], "answer": {"summary": "Teams A and B meet.", "actions": [{"rank": 1, "action": "Teams A and B go.", "reason": "r"}], "suggestions": []}}
    assert ai.apply(rows, "m", res, {"aaaaaaaa-1": "Team A", "bbbbbbbb-1": "Team B"}) == "Team aaaaaaaa and Team bbbbbbbb meet." and rows[0]["ai_action"] == "Team aaaaaaaa and Team bbbbbbbb go."
