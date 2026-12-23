# Architecture

Two ideas hold it together.

**One report model.** Every tool translates to and from the same report, and no tool translates directly to another.

```mermaid
flowchart LR
  P[Person] --> APP[App and console<br/>ui/app, ui/console]
  APP --> CHAT[Chat, see AGENTIC-LAYER.md<br/>engine not in this copy]
  APP --> SHARE[Share, schedule, audit<br/>services/share]
  APP --> EXP[PDF, Word, Excel, PowerPoint<br/>services/export]
  W[Report writer<br/>platform/writer] --> EXP
  APP & CHAT & SHARE & EXP & W --> DATA[Data service<br/>platform/access/data-service]
  DATA --> LP[lenspack: approved measures]
  LP --> DB[(Campaign data)]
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

## How a question becomes a number

1. A person picks or types a question.
2. It becomes a query that names approved measures and dimensions. No language model writes SQL.
3. The data service adds the person's own limits, then answers. The app shows the figure, the formula and the query.
4. Sentences about figures go through a checker (`platform/writer/claims`) that compares each number, place, date and comparison with the result.

## Parts and ports

How to change an address: [SETTINGS.md](SETTINGS.md).

| Part | Folder | Default port |
|---|---|---|
| Campaign data through lenspack | `app/` | 8510 |
| The same data with the policy on | `platform/access/data-service/` | 8535 |
| App: Home, Ask, Reports, Data, reading pages | `ui/app/` | 8518 |
| Console: report setup | `ui/console/` | 8540 |
| Export: PDF, Word, Excel, PowerPoint, CSV and more | `services/export/` | 8514 |
| Share: saving, templates, schedules, alerts, audit | `services/share/` | 8515; test inbox 8516 |
| Superset | `services/export/superset/` | 8517 |
| Superset dashboards by role | `platform/superset-dashboards/` | |
| Keycloak and its DIGIT-style theme | `platform/identity/` | 8520 |
| Access policy, compiler and console | `platform/access/` | 8526 |
| Files, Parquet, signed links, background tasks | `platform/storage/` | 8522, 8523, 8528, 8542 |
| ClickHouse and a page for SQL | `platform/warehouse/` | 8524, 8525 |
| Report writer | `platform/writer/` | 8527 |
| Front door: one home page after sign-in | `platform/door/` | 8551, behind a proxy on 8500 |
| Colours, type and shared controls | `ui/shared/` | |
