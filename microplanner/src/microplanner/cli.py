"""Developer CLI: run the whole pipeline on a file, answering checkpoints automatically.

    uv run microplanner run tests/fixtures/messy_microplan.csv \
        --boundaries tests/fixtures/boundaries.json --scope TST_DIST --out var/package.json

``--auto`` answers every human checkpoint with the default (accept mapping, take the best boundary
candidate >= 80 or mark as new, accept all suggestions). Use it to see your node's effect end to end.
"""

from __future__ import annotations

import argparse
import json
import logging
from pathlib import Path
from typing import Any

from langgraph.types import Command

from microplanner.adapters.hcm.boundary import StaticBoundarySource
from microplanner.adapters.llm import build_llm
from microplanner.pipeline.builder import build_graph
from microplanner.pipeline.deps import Deps
from microplanner.utils.ids import new_id


def auto_answer(checkpoint: dict[str, Any]) -> dict[str, Any]:
    kind = checkpoint["type"]
    if kind == "confirm_mapping":
        return {"accept": True}
    if kind == "resolve_boundaries":
        out = []
        for item in checkpoint["items"]:
            top = (item["candidates"] or [None])[0]
            if top and top["score"] >= 80:
                out.append(
                    {"record_key": item["record_key"], "status": "matched", "boundary_code": top["code"]}
                )
            else:
                out.append({"record_key": item["record_key"], "status": "new_settlement"})
        return {"resolutions": out}
    if kind == "review_suggestions":
        return {
            "decisions": [{"issue_id": i["issue_id"], "decision": "accepted"} for i in checkpoint["issues"]]
        }
    raise ValueError(f"no auto answer for checkpoint {kind!r}")


def run(args: argparse.Namespace) -> int:
    graph = build_graph(Deps(llm=build_llm(), boundaries=StaticBoundarySource(Path(args.boundaries))))
    cfg = {"configurable": {"thread_id": new_id("cli")}}
    path = Path(args.file)
    state: Any = {
        "plan_id": new_id("P"),
        "plan_name": args.name,
        "tenant_id": "local",
        "campaign_type": args.campaign,
        "scope_boundary_code": args.scope,
        "issues": [],
        "events": [],
        "files": [{"file_id": "F1", "filename": path.name, "path": str(path), "sha256": ""}],
    }
    while True:
        graph.invoke(state, cfg)
        snap = graph.get_state(cfg)
        if not snap.interrupts:
            break
        checkpoint = snap.interrupts[0].value
        print(f"checkpoint: {checkpoint['type']}")
        state = Command(resume=auto_answer(checkpoint))
    values = graph.get_state(cfg).values
    for issue in values.get("issues", []):
        print(f"[{issue['severity']}] {issue['rule']}: {issue['message']} ({issue['status']})")
    if values.get("package"):
        out = Path(args.out)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(values["package"], indent=2, ensure_ascii=False), encoding="utf-8")
        print(f"package written to {out}")
        return 0
    print("pipeline stopped before export (see fatal issues above)")
    return 1


def main() -> None:
    parser = argparse.ArgumentParser(prog="microplanner")
    sub = parser.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run", help="run the pipeline on a file with automatic answers")
    r.add_argument("file")
    r.add_argument("--boundaries", required=True, help="boundary JSON (StaticBoundarySource format)")
    r.add_argument("--scope", required=True, help="scope boundary code")
    r.add_argument("--campaign", default="llin_mass_campaign")
    r.add_argument("--name", default="CLI plan")
    r.add_argument("--out", default="var/package.json")
    args = parser.parse_args()
    logging.basicConfig(level=logging.WARNING)
    raise SystemExit(run(args))


if __name__ == "__main__":
    main()
