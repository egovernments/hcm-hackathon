# Agentic Reporting Layer

Use case 06, team Null Junction. Status: 24 December 2026. All data and people are made up.

## What it is, and for whom

A district data officer needs a report during a campaign. Today that means a request to a technical team and a wait. Here they ask, check how the figure was counted, change the report and send it themselves.

- **District officers and supervisors** see their own area, and where to look first.
- **State and national managers** compare areas and get finished documents.
- **Partners** get versions of their own, without small counts and internal details.
- **Data analysts** see each formula and query, and prepare reports for others.

## Start it

You need git, Node 24, Python 3.12 and ClickHouse: with Docker it comes by itself, without Docker install [the program](https://clickhouse.com/docs/install). Docker also adds a test inbox for emails.

```bash
./start.sh
```

Open http://127.0.0.1:8518 when it says "Ready". The first start fetches and builds everything, ten to twenty minutes; later ones take under a minute. Ctrl+C stops everything.

Run one copy on a machine: the ports and the names of the Docker containers are fixed. If the folder's path is very long, the export service may not start; then use `EXPORT_TMP=/tmp/our-export ./start.sh`. Everything in that folder is deleted at each start.

## The demo, step by step

Pick a person at the top right. There is no password: this is a simulation of roles.

1. **District data officer, Belepim. Home.** The result in one sentence: 90% of the target, down from 91% in cycle 1 to 86% in cycle 3.
2. **"See the report".** Below the result it says where to look first: Belozu, 81%, and the health centre where a medicine ran out.
3. **"Ask" in the menu, then "Look inside Belozu".** Two health centres: 71% and 91%. Every underlined part of the question can be changed.
4. **"How is this counted?"** The formula, the number of records, the dates and the query. "Close" it again: the panel covers the next button.
5. **"Add to report".** Under "Dates" choose "Last 3 days": 12.3% and 94.7%. The curved arrow at the top takes it back.
6. **"Save", and "Save" again under the name, then "Download", "Word".**
7. **"Send", "I have checked", "Email".** Tick the state programme manager and send. The message is in the test inbox, http://127.0.0.1:8516, with the report as PDF. "Repeat every week" sends it each week. Nothing reaches a real person.
8. **Pick "Partner, Zemebodor" at the top right and open http://127.0.0.1:8518/r/smc-2026.** Districts only, and small counts are held back.
9. **Report writer, http://127.0.0.1:8527.** "Minister brief, one page", "SMC 2026", "Write". After about ten seconds there is a one-page document. It lists the sentences its checker couldn't confirm, and a person approves it.

## What works, and what doesn't

| Works in this copy | Doesn't, or not yet |
|---|---|
| Questions by tapping, reports, templates, files, email to a test inbox, schedules, alerts | **Ask AI:** the engine isn't in this copy. The app says that the chat can't be reached |
| One access policy for the app, files, sharing and the writer | Turning a Superset dashboard into a report, and back: follows in a later push |
| The report writer, by fixed rules | WhatsApp and SMS are previews |
| Keycloak, Superset, ClickHouse and file store: set-up scripts, each started separately | A start of all of these with one command |

- It was not tested with field users. French needs a native speaker's check.
- It has no https and no backups.
- If the same child or household is really visited twice on one day with the same result, such as absent twice, the second visit is wrongly marked as a duplicate.
- The open points of the access rules are in the [README](README.md#known-limits-of-the-access-rules).

## How it uses HCM and DIGIT

- **Data:** the made-up records have the table and column names of DIGIT HCM, taken from its public code: [docs/data/DEFINITIONS.md](docs/data/DEFINITIONS.md).
- **Measures:** our definitions stand beside those of DIGIT's public dashboards, with the differences: [docs/data/DEFINITIONS.md](docs/data/DEFINITIONS.md).
- **Sign-in:** one Keycloak realm for each tenant and roles in the token, as in DIGIT 3's public documentation: [platform/identity/README.md](platform/identity/README.md#what-a-sign-in-says).
- **Not yet:** it doesn't call a running HCM or DIGIT service.

## More

[Architecture](docs/ARCHITECTURE.md) · [The AI layer](docs/AGENTIC-LAYER.md) · [Privacy](PRIVACY.md) · [Settings](docs/SETTINGS.md) · [Tests](README.md#tests) · [Automatic checks](ci/README.md) · [Other people's work](THIRD-PARTY.md)
