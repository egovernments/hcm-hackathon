#!/usr/bin/env python3
"""Copies the shared colours, parts and typefaces into the theme, so Keycloak needs nothing outside this folder. Run after a change in ui/shared."""
import re, shutil
from pathlib import Path

HERE = Path(__file__).resolve().parent
SHARED, CSS = HERE.parents[2] / "ui/shared", HERE / "digit/login/resources/css"
KEEP = re.compile(r"(roboto|fira-sans)[a-z-]*-(400|500|700)-normal\.woff2|LICENSE-(roboto|roboto-condensed|fira-sans)\.txt")


def main():
    shutil.rmtree(CSS / "fonts", ignore_errors=True)
    (CSS / "fonts").mkdir(parents=True)
    for f in ("tokens.css", "digit.css"): shutil.copy(SHARED / f, CSS / f)
    for f in (SHARED / "fonts").iterdir():
        if KEEP.fullmatch(f.name): shutil.copy(f, CSS / "fonts" / f.name)
    digit = re.search(r'\[data-theme="digit"\] \{(.*?)\n\}', (SHARED / "tokens.css").read_text(), re.S)[1].lower()
    page = (HERE.parent / "lib/node/page.mjs").read_text()
    odd = sorted({c for c in re.findall(r"#[0-9a-f]{6}", page)} - set(re.findall(r"#[0-9a-f]{6}", digit)))
    if odd: raise SystemExit(f"lib/node/page.mjs uses colours the DIGIT theme no longer has: {', '.join(odd)}")


if __name__ == "__main__":
    main()
    print("Theme files are up to date.")
