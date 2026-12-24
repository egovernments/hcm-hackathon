# Architecture

**Data comes in, the system acts, and people decide.** Reports are one result of that. The other is the event engine: something happens in the field, a rule matches, an agent proposes, and a person says yes.

Three ideas hold it together.

**One report model.** Every tool translates to and from the same report, and no tool translates directly to another.

```mermaid
flowchart LR
  P[Person] --> APP[App, with report setup<br/>ui/app]
  APP --> CHAT[Chat, see AGENTIC-LAYER.md<br/>engine not in this copy]
  APP --> SHARE[Share, schedule, audit<br/>services/share]
  APP --> EXP[PDF, Word, Excel, PowerPoint<br/>services/export]
  W[Report writer<br/>platform/writer] --> EXP
  APP & CHAT & SHARE & EXP & W --> DATA[Data service<br/>platform/access/data-service]
  DATA --> LP[lenspack: approved measures]
  LP --> DB[(Campaign data)]
  FIELD[Field reports] --> ENG[Engine: event log, rules, agents<br/>platform/engine] -->|proposal| P
```

How the chat and the report writer use AI: [AGENTIC-LAYER.md](AGENTIC-LAYER.md).

**One access policy.** `platform/access/policy.yaml` is the only place where a role's rights are written. A compiler turns it into each tool's own settings. The same questions, asked as the same people, then check every tool.

```mermaid
flowchart LR
  KC[Keycloak: who you are,<br/>your role, your areas] -->|token| POL[policy.yaml]
  POL -->|compile| A[Data service]
  POL -->|compile| B[Superset roles and row rules]
  POL -->|compile| C[ClickHouse roles and row policies]
  POL -->|compile| D[File links]
  POL -->|compile| E[Share service rights]
```

- Keycloak holds people, roles and areas. The policy says what a role may do. Tools hold only compiled copies.
- The default is no access. If the policy can't be read, services refuse everyone.
- One Keycloak realm for each tenant, as in DIGIT 3's public documentation.

**Assistants and system agents are never mixed.** An assistant (Ask AI, the report writer) works for the person using the screen, starts when that person asks, and has that person's rights. A system agent works for the engine, starts when a rule calls it, and has a role of its own.

What an agent may do without a person has five levels: not allowed, only log it, alert someone, ask permission, act. The lowest limit counts: the action's, the rule's, the agent's own or the access policy's. Silence is never a yes. Rules are files, so a new case needs no new code. Details: [the engine's contract](../platform/engine/CONTRACT.md).

## How a question becomes a number

1. A person picks or types a question.
2. It becomes a query that names approved measures and dimensions. No language model writes SQL.
3. The data service adds the person's own limits, then answers. The app shows the figure, the formula and the query.
4. Sentences about figures go through a checker (`platform/writer/claims`) that compares their numbers, places, dates and comparisons with the result. It doesn't catch every wrong rank or count of places ([known gaps](AGENTIC-LAYER.md#not-there-yet)).

**Where the figures are kept.** In ClickHouse, the database HCM uses for its analytics. The data service only reads it. At each start it also makes two kinds of tables that depend on the access policy, in a database of its own: the visits in random order, and the totals partners may see. People who write SQL have a database of their own there, with column and row rules ([how](../platform/warehouse/README.md)).

**Where DuckDB is still used.** `app/scripts/build-data.mjs` makes the made-up campaign in a DuckDB file, and the loader copies it into ClickHouse. The app, its reports, files and emails never read that file. Superset still does: its dashboards read a copy of it, not ClickHouse. The files service previews uploads with DuckDB, and `app/lenspack.yaml` is optional: it serves the file without the access policy, for work on the data pack. The engine keeps its events in a file. `platform/reconcile` compares the figures of the parts with each other.

## Parts and ports

How to change an address: [SETTINGS.md](SETTINGS.md).

| Part | Folder | Default port |
|---|---|---|
| Campaign data through lenspack | `app/` | 8510 |
| The same data with the policy on | `platform/access/data-service/` | 8535 |
| App: Home, Ask, Reports, Data, report setup, reading pages | `ui/app/` | 8518 |
| Export: PDF, Word, Excel, PowerPoint, CSV and more | `services/export/` | 8514 |
| Share: saving, templates, schedules, alerts, audit | `services/share/` | 8515; test inbox 8516 |
| Superset | `services/export/superset/` | 8517 |
| Superset dashboards by role | `platform/superset-dashboards/` | |
| Keycloak and its DIGIT-style theme | `platform/identity/` | 8520 |
| Access policy, compiler and console | `platform/access/` | 8526 |
| Files, Parquet, signed links, background tasks | `platform/storage/` | 8522, 8523, 8528, 8542 |
| ClickHouse and a page for SQL | `platform/warehouse/` | 8524, 8525 |
| Report writer | `platform/writer/` | 8527 |
| Engine: event log, rules, agents and approvals | `platform/engine/` | 8580 |
| Call page: report by call, typed or with a voice | `platform/call/` | 18700 |
| Comments on the app's screens, for the team | `platform/feedback/` | 18640 |
| What the AI chat did, for the national role; the chat itself isn't here | `platform/chat-log/` | 18650 |
| Field simulation: one day with and without the engine. Simulated, not measured | `platform/field/` | 18595 |
| Comparing the figures of all parts | `platform/reconcile/` | |
| Front door: one home page after sign-in | `platform/door/` | 8551, behind a proxy on 8500 |
| Colours, type and shared controls | `ui/shared/` | |

## What isn't there

- **In this copy:** the engine behind "Ask AI", and the bridge between Superset and reports.
- **The engine's agents give prepared answers** unless a model is set up.
- **WhatsApp, SMS and phone calls** need a provider. Email reaches only a test inbox.
- **DIGIT 3:** sign-in and tenants follow its public documentation, but it hasn't been connected to an installation.
- **One role and one area for each person.** Nobody's roles are merged.
