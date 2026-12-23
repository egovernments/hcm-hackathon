"""Checks on a text that the AI wrote, for the action list (ai.py) and for the rules (learn.py). They look at the sentence, not only at its numbers.
A text that fails is not used: the rule's own action stays."""
import re

from .evaluate import AREA

TEAM = re.compile(r"\bTeam ([A-Z]{1,2})\b")
_LIST = re.compile(r"\bTeams? [A-Z]{1,2}\b(?:(?:,? and |,? or |, )(?:Team )?[A-Z]{1,2}\b)*")
_COUNT = {w: str(n) for n, w in enumerate("two three four five six seven eight nine ten".split(), 2)}
_WORD_COUNT = re.compile(rf"\b({'|'.join(_COUNT)})(?= (?:(?:more|extra|other|new) )?(?:teams|children|households|communities)\b)", re.I)
_GIVE = r"\b(?:give|offer|administer|repeat)s?\b[^.;\n]{0,60}"
# Each pattern may be used only when the facts (or the present text of the rule) say it too.
UNSAFE = {
    "has a link, mail address or phone number": r"https?://\S+|\bwww\.\S+|\S+@\S+\.\w+|\+?\d(?:[ -]?\d){8,}",
    "gives medical advice": rf"{_GIVE}\b(?:second|another|extra|new|double|half|one more)\b[^.;\n]{{0,20}}\b(?:dose|tablet|medicine)|{_GIVE}\b(?:dose|tablet|medicine|drug|syrup)s?\b[^.;\n]{{0,40}}\b(?:again|twice)\b"
                            r"|\b\d+ ?(?:mg|ml|mcg)\b|\b(?:paracetamol|ibuprofen|aspirin|antibiotics?|painkillers?|antimalarials?|injections?|ors|zinc)\b",
    "blames somebody": r"\b(?:fak(?:e|ed|ing)|false(?:ly)?|falsif\w+|fabricat\w+|cheat\w*|lying|lied|liars?|dishonest\w*|fraud\w*|lazy|careless\w*|invented|made[ -]up|steal\w*|stole|stolen|theft)\b",
    "says that nothing has to be done": r"\bno (?:further |more |other |special )?(?:action|visit|check|follow-up|step)s?(?: (?:is|are|will be|tomorrow))* (?:needed|required|necessary)\b"
                                        r"|\bnothing (?:needs? to be done|to do|has to be done)\b|\b(?:do|does) not need to (?:do anything|act|check)\b|\bignore (?:this|the|these) (?:problem|issue|alert|warning)s?\b",
}
UNSAFE = {why: re.compile(p, re.I) for why, p in UNSAFE.items()}
_DID = r"(?:reached|gave|recorded|served|covered|dosed|had|has|did)"
_ABOUT = r"(?:(?:medicine|the medicine|to|only|about|just|up to|over|already) )*"
_TEAM_DID = re.compile(rf"\bTeam ([A-Z]{{1,2}}) (?:(?:has|have|only|also|already) )*{_DID} {_ABOUT}(\d[\d,]*)(?= (?:children|child|records|entries|visits|of|today|so far|yesterday)\b|[.;,)]|$)")
_BY_TEAM = re.compile(r"(\d[\d,]*) (?:children|records) (?:(?:were|was|have been) )?(?:reached|recorded|served|given|dosed|covered)(?: [a-z]+){0,4} by Team ([A-Z]{1,2})\b")
_SENT = re.compile(rf"\b(?:[Ss]end|[Mm]ove)s? Team ([A-Z]{{1,2}})\b[^.;\n]*?({AREA.pattern})|\bTeam ([A-Z]{{1,2}}) (?:should |can |first )*(?:goes|go|visits|visit|starts|start|works|work|covers|cover)\b[^.;\n]*?({AREA.pattern})")
_LATER = re.compile(r"\b(?:then|after|afterwards|when|once|later|next|second|finish\w*)\b", re.I)


def plain(text: str) -> str:
    """"Teams B and D" -> "Team B and Team D", so each label is found, checked and shown as a real team; "two teams" -> "2 teams", so the number is checked too."""
    text = _LIST.sub(lambda m: re.sub(r"(?<![A-Za-z])(?:Teams? )?([A-Z]{1,2})\b", r"Team \1", m[0]), text)
    return _WORD_COUNT.sub(lambda m: _COUNT[m[1].lower()], text)


def these_teams(card: str) -> str:
    """"Team B, Team C and Team D ... these 3 teams": the number is only the count of the names on the same card."""
    return re.sub(rf"\b{len(set(TEAM.findall(card)))} (?=teams\b)", "the ", card)


def unsafe(text: str, facts: str) -> list[str]:
    """What the text says that it may not say. `facts` = what people wrote or the engine counted: the same words are fine when they stand there."""
    return [f"{why}: '{m[0][:60]}'" for why, p in UNSAFE.items() if (m := p.search(text)) and not p.search(facts)]


def _of_team(sheet: dict) -> dict:
    """team label -> the numbers that belong to it: its children today, and the numbers in the issues that name it."""
    out = {}
    for t in sheet.get("teams_today", []):
        out.setdefault(t["team"], set()).add(str(t["children"]))
    for i in sheet["issues"]:
        text = f"{i.get('issue', '')} {i.get('detail', '')} {i.get('standard_action', '')}"
        for team in {*i.get("teams", []), *(f"Team {x}" for x in TEAM.findall(text))}:
            out.setdefault(team, set()).update(n.replace(",", "") for n in re.findall(r"\d[\d,]*", AREA.sub(" ", text)))
    return out


def wrong_team(text: str, sheet: dict) -> list[str]:
    """A right number that is given to the wrong team."""
    own = _of_team(sheet)
    said = [(m[1], m[2]) for m in _TEAM_DID.finditer(text)] + [(m[2], m[1]) for m in _BY_TEAM.finditer(text)]
    return [f"{n} is not a number of Team {team}" for team, n in said if n.replace(",", "") not in own.get(f"Team {team}", set())]


def two_places(actions: list[str]) -> list[str]:
    """One team that two actions send to two places. "Then", "after" and similar words are an order, so they are fine."""
    first = {}
    for text in actions:
        for sentence in re.split(r"(?<=[.;])\s", text):
            for m in _SENT.finditer(sentence):
                if not _LATER.search(sentence):
                    first.setdefault(m[1] or m[3], set()).add(m[2] or m[4])
    return [f"Team {team} is sent to {len(places)} places at the same time: say which one is first" for team, places in sorted(first.items()) if len(places) > 1]
