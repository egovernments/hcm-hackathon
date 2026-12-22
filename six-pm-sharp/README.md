# Six PM Sharp · Supervisor Next Best Action

Every evening a field supervisor has to close the day and set up tomorrow for five or six teams. We turn the day's data into a short list of risks, each with a suggested next action, and turn the supervisor's decisions into a checked plan for tomorrow.

| File | What it is |
|---|---|
| [docs/intent.md](docs/intent.md) | Why: the problem, the outcome we want, constraints, success criteria S1 to S9, open questions and dated decisions |
| [docs/spec.md](docs/spec.md) | What: requirements R1 to R16, architecture, data we read, store, API, plan check, tests |
| [docs/plan.md](docs/plan.md) | How: the changes in waves, each with its proof, the order of work, and where each success criterion is proven |
| [RECOMMENDATIONS.md](RECOMMENDATIONS.md) | How a recommendation is produced, the rules, follow-up and the plan check |
| [service/](service/) | The service: starts on port 8080, serves the screen, `/health` and the rules. See [service/README.md](service/README.md) |
| [mock/index.html](mock/index.html) | The frozen design: a clickable web console and twelve phone screens. Open it in a browser |
| [mock/screens/](mock/screens/) | Screenshots of the main screens |

## Status on 22 December

- **Done:** problem and plan, the recommendation design, and the frozen mock.
- **Started:** the service skeleton and the rules file, with tests.
- **Not done:** the daily run, the store and the decisions API. No rule runs against real data yet.

The mock uses sample figures only. It contains no campaign data and no credentials.

## Team

Hari Prasad, Pradeep Kumar C M, Nikhil Mulinti
