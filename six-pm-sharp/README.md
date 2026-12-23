# Six PM Sharp · Supervisor Next Best Action

Every evening a field supervisor has to close the day and set up tomorrow for five or six teams. We turn the day's data into a short list of risks, each with a suggested next action, and turn the supervisor's decisions into a checked plan for tomorrow.

| File | What it is |
|---|---|
| [docs/intent.md](docs/intent.md) | Why: the problem, the outcome we want, constraints, success criteria S1 to S9, open questions and dated decisions |
| [docs/spec.md](docs/spec.md) | What: requirements R1 to R16, architecture, data we read, store, API, plan check, tests |
| [docs/plan.md](docs/plan.md) | How: the changes in waves, each with its proof, the order of work, and where each success criterion is proven |
| [RECOMMENDATIONS.md](RECOMMENDATIONS.md) | How a recommendation is produced, the rules, follow-up and the plan check |
| [service/](service/) | The service: starts on port 8080, serves the screen, `/health` and the rules. See [service/README.md](service/README.md) |
| [mock/index.html](mock/index.html) | The supervisor screen the service serves, with twelve phone screens as a mock |
| [mock/screens/](mock/screens/) | Screenshots of the main screens |

## Status on 23 December

Deployed, on real campaign data (counts only), and opened from inside the HCM Console.

- **Before Day 1:** a Plan tab shows what is not ready (people, capacity, stock), what to do about it and a suggested day plan ([docs/plan-before-day-1.md](docs/plan-before-day-1.md)).
- **During the day:** Today so far, from the records received before 14:00, and an hourly check.
- **Evening:** risks ranked by what is at stake, each with a suggested action; the supervisor decides, adds their own recommendations, changes and confirms tomorrow's plan. The plan is checked before it can be confirmed.
- **Handover:** the district supervisor prepares; the health facility supervisor sees the confirmed plan; a notice is stored for that supervisor and for each team ([docs/extension-and-handover.md](docs/extension-and-handover.md)).
- **Extension:** days can be added; the target stays and what is left is spread over the days left. Each day's target and result are kept together.
- **One frame for every page:** a left menu with Day 0 (preparation), each day and the moments of the open day (morning meeting, during the day, end of day, day summary), and one headline that says where the day stands.
- **Team plans:** one card a team with its target and what it does first, second, third, as a draft and as sent (`team-plans.html`).
- **Late data:** a plan confirmed without a team's data says so; data that arrives later flags the plan and shows the confirmed version against the new figures. A new version is sent only when the supervisor confirms it ([docs/late-data-and-versions.md](docs/late-data-and-versions.md)).
- **Rules:** a standard set, a set for each campaign type changed only by a system administrator, and changes for one campaign ([docs/rules-catalogue.md](docs/rules-catalogue.md)).
- **Not done:** notices are stored and shown, not sent by SMS or push. Nothing is written back to HCM. The phone screens are still a mock.

The supervisor decides on penalties, payment exclusions and reassignment; the service only suggests. No credentials and no campaign data are in the repo.

## Team

Hari Prasad, Pradeep Kumar C M, Nikhil Mulinti
