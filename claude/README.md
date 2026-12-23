# Codebase context

Written 2026-12-22 on branch `the-daily-dozen` from reading code (nothing built or run). Verify before relying on it.

One git repo, a flat snapshot of six eGov repos: no submodules, no upstream link (see root `README.md`).

| Read | When working on | Directory |
|---|---|---|
| [hackathon.md](hackathon.md) | **Start here**: team goal, status, blockers | `hackathon/`, `docs/` (dashboard) |
| [plan.md](plan.md) | The design being built and recommendations | |
| [architecture-component.puml](architecture-component.puml), [architecture-sequence.puml](architecture-sequence.puml) | Whiteboard design as UML | |
| [recommendation-engine.md](recommendation-engine.md) | **Newest NBA engine** (merged into the team branch) | `recommendation-engine/` |
| [backend-services.md](backend-services.md) | Services, Kafka/persister, NBA insights engine, DAG and persister mapping | `health-campaign-services/` |
| [frontend-health.md](frontend-health.md) | Web console (React 19), severity rulesets UI | `DIGIT-Frontend/` |
| [ui-libraries-and-core.md](ui-libraries-and-core.md) | Component libraries, core micro-ui | `DIGIT-UI-LIBRARIES/`, `DIGIT-Frontend-core/` |
| [field-worker-app.md](field-worker-app.md) | Flutter mobile app | `health-campaign-field-worker-app/` |
| [devops.md](devops.md) | Helm, env config, Terraform, CI | `health-campaign-devops/`, `.github/` |
| [check_score.py](check_score.py) | **Before every push**: our leaderboard score for the local files | |
| [push-pr skill](../.claude/skills/push-pr/SKILL.md) | **Commit, push, pull request, pull**: runs all push rules and checks | `.claude/skills/push-pr/` |

Traps:
- The health web app installs **published npm packages**, so edits in `DIGIT-UI-LIBRARIES` or `DIGIT-Frontend-core` do not affect it.
- Uncommitted edits to `index.html`, `globalConfig.js`, `start-dev.js` are local dev setup: don't commit them casually.
