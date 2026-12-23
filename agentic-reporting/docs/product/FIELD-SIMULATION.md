# One field day, twice: a simulation

Design, 23 December 2026. Everything here is made up, and every screen and figure says "Simulated, not measured".

**What became of it (same day):** built in `platform/field/`, started with `node server.mjs`. It went beyond the first design, which stands below. Where they differ, the page and `platform/field/public/js/assumptions.js` count:
- **A round of four days** (3 to 6 July) instead of one day, in **three cases**: paper; HCM on phones, with somebody reading the report later; phones with the engine. Only the last difference is the engine's.
- **In the evening** the plan for the next day refills bags, asks teams that stayed away, goes back to families who were out where time is left, and moves workers. Nobody is added, and a second visit takes as long as a new one.
- **Result, simulated and not measured:** the engine does about as well as somebody who reads every report the same evening. The longer reports lie unread, the more it adds. Over 1,000 simulated rounds with our guesses, about 40 more children treated than with HCM on phones, of 4,436 planned visits (8 of 10 rounds: 0 to 140); 0 if somebody reads the report the same evening, 101 if it takes three days. 65 rounds ended with fewer children.
- **One rule in the plan, the same for whoever reads the report:** helpers first go where nobody has been yet. Without it the engine adds about 32 instead of 40. Its price: the lead in families revisited falls from 22 to 4.
- The four proposed event types and the link to an engine are not built.

**The idea:** one day runs twice with the same families, stock and rider. Only one thing differs: **when the hub learns something**.

# The first design

## 1. The day

- **Belepim district, SMC 2026, Friday 3 July.** From our made-up data: 4 wards, 10 health facilities, 20 teams with 86 workers, 1,109 visits, 1,036 children treated. We add one hub, walking distances, batteries and signal.
- **Each team** leaves the hub at 07:00 with medicine and a list of homes, and is back by 17:00. Families may refuse or be out.
- **Placed on purpose:** one team in Belozu gets too little medicine and runs out in the morning.
- **Fixed seed:** each family and team has its own fixed chance, so both runs meet the same refusals and closed doors.

## 2. What the engine gets, and when

Each event has the time it happened (`data.happened_at`) and the time the hub learned of it (`at`). The engine only gets it at `at`, as totals per ward. Until then it exists only in the simulation's own file, which no rule or agent can read. Team positions stay in that file too.

- **Existing types:** `visit.recorded_batch`, `delivery.recorded_batch`, `refusal.reported`, `stock.level` and `sync.up` when a team is back; `stock.reported_out` and `reply.received` when a message gets through.
- **Missing, proposed:** `teams.sent_out`, `teams.returned`, `not_home.recorded_batch`, `plan.changed` (caused by the action that changed it).
- **Flat battery:** no event. The hub just hears nothing, as in real life.

## 3. The comparison

**As today** (the team's description): someone walks back or phones, and the paper arrives two days later. **With the engine:** the supervisor sends an SMS where there is signal, and phones upload at the hub in the evening. Without signal, the shortage takes as long to reach the hub as today.

| Figure | What it is |
|---|---|
| Time from empty bag to the hub knowing | Follows from our assumptions |
| Working hours lost waiting for medicine | Calculated |
| Children treated by 17:00 | Calculated |
| Share of the day's visits the hub knows of at 18:00 | Follows from our assumptions |

Beside them: families who refused or were out, which the engine doesn't change. We run 1,000 days with values drawn from the ranges below. We show the middle result, the range that holds 8 of 10 days, and on how many days the engine made no difference. The day on screen is the one closest to the middle, not the best one.

**All values are our guesses until the team corrects them:**

| Assumption | Used | Range |
|---|---|---|
| Hub to team, on foot at 4 km/h (3–5) | 4 km | 1–10 |
| One visit, with the walk to it | 35 min | 25–45 |
| Family out / refuses (made-up data: about 2% / 1%) | 10% / 4% | 2–25% / 1–10% |
| Teams that run out of medicine | 1 of 20 | 0–4 |
| Phone flat before the day ends | 10% | 0–30% |
| **Today:** shortage is phoned in, not walked in | 25% | 0–75% |
| **Engine:** a message gets out by SMS | 60% | 20–90% |
| Hub decides, once it knows (same in both) | 10 min | 2–60 |
| Rider gets ready / rides (same in both) | 20 min / 20 km/h | 10–45 / 10–30 |
| Hub has medicine to spare (same in both) | 90% | 60–100% |
| Paper reaches the hub | 2 days | 1–3 |

**Weakest point:** if most teams can already phone, the engine gains little during the day. We show at which share the gain disappears.
