# Hackathon guidelines: The Daily Dozen, use case 03 (Supervisor Next Best Action)

The rules, submission requirements and official brief we work to. Design and scope decisions live in `HACKATHON_CONTEXT.md`.

- **Last checked:** 23 Dec 2026, against #hackathon-health-campaign, the participant guidelines, the briefing deck and the scoring rules on `main`. Other linked documents: 22 Dec, about 15:00 IST.
- **Not read:** the deploy guide (needs the team login) and the credentials sheet (holds every team's logins).
- **This repo is public.** Never put keys, passwords, server addresses or data rows in this file or any other.

---

## 1. Must-follow rules

1. **Build on DIGIT HCM.** "All solutions must be built on or leverage the existing DIGIT HCM platform", and should align with its architecture "rather than being developed as standalone applications".
2. **Attend in person.** All team members must be at the venue. In-person only.
3. **Push code regularly** to `egovernments/hcm-hackathon` throughout the event. A last-minute dump scores low.
4. **Submit three things:** demo video, GitHub repository, slide deck (section 2).
5. **Use only our own team's credentials**, and don't share them outside the hackathon.
6. **Follow the data agreement:**
   - no attempts to re-identify anyone
   - no row-level data copied off the sandbox
   - only aggregates in slides and videos
7. **No secrets in the repo.** The review bot scans for them. The field app's `.env` is packed into the APK as plain text, so no secrets there either.
8. **State gaps and assumptions openly.** Judges and the bot both look for this.

## 2. What to submit

| Item | Required | Details |
|---|---|---|
| Demo video | Yes | 3–5 minutes. Explains the problem and demonstrates the solution. |
| GitHub repository | Yes | Code pushed regularly through the event. |
| Slide deck | Yes | Problem, approach, architecture and outcomes. |
| `SUBMISSION.md` | Needed by the review bot | One persona, a primary journey of 3–7 steps, a test login and the deployed address. Use the organisers' template. |

The deck, video and `SUBMISSION.md` must agree with each other.

`SUBMISSION.md` asks for a test login, but this repo is public. Ask the organisers how to supply it before committing one.

**Final presentation:** 6–8 minutes, up to 10 if needed. Cover the problem, approach, solution and potential impact. There are two prizes: Winner and Runner-up.

**Not announced yet:** the submission deadline, where to submit the video and deck, and the presentation slot.

## 3. Dates

| When | What |
|---|---|
| 22 Dec, 10:00 | Kickoff. Hacking until 20:00, dinner, then overnight hacking until 08:00. |
| 23 Dec | Breakfast is served from Day 2. Agenda not posted yet. |
| About 22:00 nightly | The review bot picks up each team's latest commit. Feedback by morning. |
| 24 Dec | Last day. Agenda not posted yet. |
| Night of 24 Dec | All accounts are revoked. The sandbox is deleted after judging. |

Record the video and take screenshots before access ends on 24 Dec.

## 4. How we're assessed

Judges decide the winners. Two automatic scores feed in: the leaderboard and the nightly review bot.

### Leaderboard (100 points)

Announced on 22 Dec, live since 23 Dec: [board](https://egovernments.github.io/hcm-hackathon/?view=board). It scores only our own work, the diff between `main` and `the-daily-dozen`, and updates about a minute after a push. Scores can go down. "This is an input, not a verdict." The rules can change; the current ones are in `hackathon/README.md` and `hackathon/scripts/score_teams.py` on `main`.

| Area | Points | What earns them |
|---|---|---|
| Code quality | 20 | Tests next to the code (10). The linter half (10) is not scored yet, so nobody can earn it. |
| Builds | 15 | Share of our own CI runs that pass |
| Security and privacy | 20 | No credentials or personal data, synthetic data only (10); a secret or package scan in CI, or a written privacy note (10) |
| Reusability | 15 | Calls a real HCM/DIGIT service (6), settings kept in config (5), no fixed environment addresses (4) |
| Commit quality | 10 | Clear messages, 400 added lines or fewer per commit on average, issue numbers |
| Hygiene | 10 | No build output (4), no very large files (3), work goes through a pull request (3) |
| Steady progress | 10 | Share of three-hour blocks since our first commit that contain a commit |

What we do before each push is in `CLAUDE.md`, "Limits".

### Nightly review bot

The bot's scores (1–4 per criterion) are feedback only, but they show what is valued.

| Criterion | Strong | Weak | For us |
|---|---|---|---|
| Innovation | Fresh approach; AI where it adds value | Re-implements an existing report | Show what we add beyond the dashboard |
| Working solution | Runs end to end on sandbox data | Doesn't run, or mock data only | Use real queries and API calls |
| User-centric design | Clear user; fits field staff | Only a developer could use it | Design for the CS supervisor before the 6 PM meeting; works on a phone |
| Real-world applicability | Handles real data problems | Clean data only | Handle poor GPS, duplicates and test campaigns; show an adoption path |
| Platform thinking | Config-driven, works across states | Hard-coded to one state | Configurable tenant; HCM boundaries; test on 2+ states |
| Completeness | End to end, gaps stated | A fragment | Include an assumptions and gaps section, and a roadmap |
| Technical soundness | Built on HCM APIs; secure; scales | Standalone; secrets in repo | Reuse HCM services; avoid heavy queries |
| Collaboration and story | Clear story, steady commits | Last-minute dump | Everyone commits, every day |
| Responsible data use | Aggregates only | Row dumps | No data files in the repo |

**Evaluation committee:** Viraj, Jojo, Abhishek Jain, Rahul Nayak, Madhavan.

## 5. Our brief: Supervisor Next Best Action

Source: the "Detailed" use case document. It is newer than the brief copied into the `HACKATHON_CONTEXT.md` appendix. Use this version.

**Goal:** a daily run that turns campaign data into a ranked, stored, evidence-backed list of actions per carré, ready for the supervisor's end-of-day meeting.

### Baseline deliverables

- [ ] 1. **Scheduled daily run** that evaluates every carré and rolls results up to the CS.
- [ ] 2. **Recommendations table in the analytics store**, keyed by campaign, boundary code, campaign day and rule. Holds severity, evidence, action, rule version and generation time. Re-runs create no duplicate rows.
- [ ] 3. **A penalty model.** Confirmed in scope. The brief gives no definition, and how it works is not decided yet.
- [ ] 4. **Attribution by boundary.** Records count in the carré they fall in, using location. The login is only a label.
- [ ] 5. **Versioned rule configuration.** Thresholds and actions live in config, and each row records its rule version.
- [ ] 6. **At least one working rule per severity level**, with its data source documented.
- [ ] 7. **A Superset view** filtered by campaign, boundary and day, ranked by severity.
- [ ] 8. **Recurrence across days** shown for each carré.
- [ ] 9. **A readiness log:** run start, run finish and any failures.
- [ ] 10. **Reusable:** a repo, a README and an open licence.

### Starting rules (from the mock, not yet agreed)

| Severity | Rules |
|---|---|
| Critical | No vaccinations recorded · whole planned zone with no visits |
| High | 10+ refusals today · 15+ refusals to date · coverage 15+ points behind plan · vial wastage above 25% · 4+ planned blocks unvisited |
| Medium | 30+ missed children outstanding · all records synced after 17:00 · minutes with 4+ entries · records inside another team's carré |
| Low | First vaccination after 09:00 |

### What the demo must show

Two simulated campaign days for one CS and its carrés:

1. The day 1 run executes **on a schedule, not on page load**, and finishes before the stated meeting time.
2. The Superset view, filtered to the CS, shows a ranked list with a ranked list per carré beneath it. Each row has severity, evidence (actual against threshold), action and rule version.
3. One team recorded inside another team's carré. Those records count where they happened, and the "records inside another team's carré" rule fires.
4. A threshold is edited in config (for example refusals from 10 to 8) and the run repeated. Affected rows get the new version, and **day 1's original rows are still stored**.
5. Day 2 shows recurrence ("also flagged yesterday"), and shows a carré whose issue cleared.
6. Close on one number: **the share of days with recommendations ready before the meeting**.

### What the organisers say they will provide

- Seed data covering at least two days
- A Superset instance with the analytics store it reads from
- The frozen rule table
- An assumed meeting time: **6 PM local time**

## 6. Using DIGIT wherever possible

The rule is in section 1. This table is our proposed way to meet it, not something the organisers specified.

| Need | Use |
|---|---|
| Rules and thresholds | MDMS (fallback: a versioned config file, if we can't add a schema) |
| Areas (CS, carré) | HCM boundary codes |
| Login and roles | DIGIT user service; existing role `HEALTH_FACILITY_SUPERVISOR` |
| Supervisor screen | The existing field app in this repo |
| Push notifications | The existing notification service and the app's FCM handling |
| Dashboard | The Superset instance provided |
| Campaign data | The sandbox's analytics store and HCM APIs, not our own copies |

If something has to sit outside DIGIT, say why in the deck.

## 7. Repository and commits

- The repo is a **snapshot** of six eGov repos. Nothing pushed here reaches production.
- `main` is protected: changes go through a pull request. No approval is needed; you can merge your own.
- **We push only to `the-daily-dozen`**, no other branch. Team branches are unprotected. The board scans every branch.
- The board matches commits by GitHub username in `hackathon/teams.yml` at the repo root. On `main`, all six of us are mapped.
- Our `usecase` there is blank. The team decided on 22 Dec to leave it.
- Board: https://egovernments.github.io/hcm-hackathon/

## 8. Building and deploying

### Field app

- Exact versions: **Flutter 3.22.2, Java 17, Android SDK 34**. Newer versions break the build. Don't run `flutter upgrade`.
- Work in `apps/health_campaign_field_worker_app`:

```bash
flutter pub get
dart run build_runner build --delete-conflicting-outputs
flutter build apk --release
```

- **Push notifications need Firebase.** Put `google-services.json` in `android/app` and build with `-PUSE_GOOGLE_SERVICES`. Without both, push doesn't work in the APK. The team is setting this up.
- `BASE_URL` and `TENANT_ID` in `.env` must match the server your login belongs to.

### Console (web)

Node.js 20 and Yarn. In `DIGIT-Frontend/health/micro-ui-react19/web`, run `yarn install`, then `yarn start`, and open `localhost:3000/workbench-ui/`.

### Sandbox

1. Log in over SSH with the team login.
2. Clone the repo and go to the folder with the `Dockerfile`.
3. Run `hack-deploy`. It builds, starts and prints an `https://<team>.hack.digit.org` address.

The service must listen on `0.0.0.0`, port 8080 by default. For a new version, `git pull` and run `hack-deploy` again.

| Command | Use |
|---|---|
| `hack-deploy <name> --port 3000` | Deploy a named service on another port |
| `hack-list` / `hack-logs <name>` / `hack-remove <name>` | List, read logs, remove |
| `hack-limits` | CPU and memory used and available |
| `hack-db` / `hack-db --show` | Read-only SQL prompt / connection details |

- Every service receives `DATABASE_URL` (read-only), `HCM_URL`, `PORT` and `TEAM`.
- **Limits:** a service starts with 1 CPU and 1 GB; a team has 8 CPUs, 16 GB and 20 containers. Queries stop after 5 minutes; 10 database connections.
- **The database is read-only.** Data stored in a container is lost on redeploy.

### Before each nightly review

- [ ] Address opens in a browser, and logs show no errors
- [ ] It uses `DATABASE_URL` and `HCM_URL`, not mock data
- [ ] The `SUBMISSION.md` journey works with the test login, on a laptop and a phone
- [ ] `SUBMISSION.md` is current, and the latest work is pushed

For one extra review a day, comment `/feedback` on our pinned feedback issue.

### Claude API key

Issued to the team contact. Team guidance: save it for the final integration. Pass it as an environment variable; never commit it.

## 9. Open points

### Ask the organisers

These are requests for access, data and answers. We build the whole product ourselves, so use a labelled stand-in rather than wait (`HACKATHON_CONTEXT.md` section 1d).

| # | Question | Why it matters |
|---|---|---|
| 1 | Where can we **write** the recommendations table? | The sandbox database is read-only, but deliverable 2 needs a table in the analytics store that Superset reads. **Blocker.** |
| 2 | What is the penalty model: who is penalised, for what, and with what effect? | It is a baseline deliverable with no definition. |
| 3 | When do the seed data, Superset access and frozen rule table arrive? | Rules and demo depend on them. |
| 4 | Will we get carré and zone shapes? | Needed to place records by GPS. |
| 5 | What is the submission deadline, and where do the video and deck go? | Not stated anywhere we read. |
| 6 | Where are the `SUBMISSION.md` template and our pinned feedback issue? | Neither was found in the repo on 22 Dec. |
| 7 | Is a team of six fine? | Guidelines say 3 to 5 members. The master sheet lists six of us. |
| 8 | Can the review bot assess an Android app? | The deck describes testing at a web address. Our supervisor screen is in the field app. |

### Settle in the team

- **Where supervisors decide.** `HACKATHON_CONTEXT.md` says the field app. The Q&A document says Superset, or a small web page.
- **Run time.** Settled on 22 Dec: a cron job step starts the engine at 17:00 local time. It must finish before 18:00.
- **AI.** The brief doesn't ask for AI, but the guidelines encourage it where it adds value. The Q&A document leaves how to combine the two open (question 23).
- **Licence.** The repo has no licence at its root. Deliverable 10 needs an open one.
- **Which environment.** Three are mentioned: the hackathon sandbox (tenant `kb`), `health-demo` and `unified-qa`. **Decided 2026-12-23: the sandbox, tenant `kb`**, as the briefing deck says. The bot's checks expect sandbox data.

## 10. Who to ask

| Topic | Contact |
|---|---|
| Requirements for our use case | Subham C, Andrew Jones |
| Expert input on our use case | Subham C, Sathish P, Ghanshyam |
| Server, credentials, access | Subhashini, Kanav, Sathish P |
| Repo access | Nikhil Mulinti |
| Field app setup | Naveen R (NR), Jatin |
| Web setup | Swathi Chatrathi |
| Backend setup | Ritik, Bhaswat |
| Anything else | Ghanshyam, Subhashini, Sathish P |

## 11. Sources

- Leaderboard rules: `hackathon/README.md` on `main`, and the 22 Dec 19:44 message in #hackathon-health-campaign
- [Participant guidelines](https://docs.google.com/document/d/1m6smDwBYbcBAOV29KBVSPZYsCP81gMHW3RR2Quisnsg/edit)
- [Briefing deck](https://docs.google.com/presentation/d/1jKL33_LCq8coPInw0ZeiOVg6ZzQufdgiXZZb0GuSWp4/edit)
- [Detailed use cases](https://docs.google.com/document/d/16kShwc8FoPdYb_DBjCjXfdsAumJ8z4Jh_Z0iFGNp4nE/edit)
- [Master sheet: teams, contacts, committee](https://docs.google.com/spreadsheets/d/1hc1gtI_dgt8Ex8tY6lByb4tO-SIdNilQlNutwENdAg0/edit)
- [Local setup guide](https://claude.ai/artifact/BUNbdCEoWpVYo59pvn5kR2)
- [Deploy guide](https://egov-hack.fw-labs.in/docs/deploy-guide) (needs the team login)
- [Design thinking templates](https://walk-the-village.vercel.app/) (optional)
- Team documents: [Q&A](https://docs.google.com/document/d/1NZwjl0eyRqv1OUZvyX81c5tjE8z1c4_T/edit), [architecture](https://docs.google.com/document/d/1i8TEIWMsvzX6rRlJQ5-5vA31TcgKv9V4/edit)
- Credentials: linked in the 22 Dec 09:54 message in #hackathon-health-campaign
