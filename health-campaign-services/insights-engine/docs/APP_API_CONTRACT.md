# App API contract: supervisor insights

Build three APIs for the insights page in the field app. This file is the full specification: implement it as written.

| # | API | Purpose |
|---|---|---|
| 1 | `POST /insights/v1/_search` | Get the insights for the boundary the supervisor selected |
| 2 | `POST /insights/v1/decision/_create` | Accept a rule, or reject it with a reason |
| 3 | `POST /insights/v1/suggestion/_create` | Send a suggestion about a rule, after deciding on it |

## Behaviour that must hold

1. A supervisor decides **once per rule per version**, within a campaign. The decision covers every card and every later day with that rule version.
2. When the rule's version changes, the supervisor is asked again.
3. A decision is final. There is no undo, edit or delete.
4. A reject needs a reason. An accept does not.
5. While Accept / Reject is showing for a rule, Suggest is hidden. After the decision, Suggest is shown instead. Suggestions can be sent any number of times.
6. A card can hold more than one rule. Each rule has its own buttons and its own decision.
7. A decision never hides a card. Insights keep coming after an accept or a reject.
8. One supervisor's decision does not affect another supervisor's buttons.

## Assumptions to confirm

Build with these unless told otherwise.

| Assumption | Why |
|---|---|
| The APIs read the tables of `insights-engine`, not `recommendation-engine` | Rule 1 needs a version per rule. `nba.recommendation.rule_version` holds the version of the whole ruleset (`recommendation-engine/engine/run.py`), so changing one rule would ask again about all of them |
| The reject reason is free text | `recommendation-engine` uses a list of reason codes, and its penalty calculation reads them. These APIs do not feed that calculation |
| Any role code containing `SUPERVISOR` may call the APIs | The app shows the insights page on the same condition |
| The phone is online when it calls | Nothing is queued offline, so the server's clock sets every time |

## Where the code goes

- Python and FastAPI, in `health-campaign-services/insights-engine/api/`. Start it with `python -m api` from `insights-engine/`.
- Add the two tables below to `schema.sql`. Add the new packages to `requirements.txt`.
- `recommendation-engine/engine/app_api.py` already has a login check to follow. Leave that service unchanged.

| Setting | Meaning |
|---|---|
| `INSIGHTS_DATABASE_URL` | Postgres, the same variable the engine uses |
| `USER_URL` | Base address of the DIGIT user service |
| `PROJECT_URL` | Base address of the HCM project service |
| `API_HOST`, `API_PORT` | Default `127.0.0.1` and `8096` |

If one of the first three is missing, stop at startup with an error that names it. Put no address or password in the code.

## Rules for all three APIs

- `POST` with a JSON body. The app adds `RequestInfo` with `authToken` to every body.
- Times are epoch milliseconds. An unknown body field is ignored.
- Use query parameters for all SQL values.
- Do not log tokens, request bodies, reasons or suggestions. The login check puts the token in the URL, so do not log that URL either.

**Login.** Call `POST {USER_URL}/user/_details?access_token=<RequestInfo.authToken>`. Take the user's `uuid`, `tenantId` and `roles` from this answer only. Never use `RequestInfo.userInfo`: the caller can change it. The `tenantId` filters every query.

**Boundary access.** A supervisor may use a boundary only inside a project assigned to them:

1. `POST {PROJECT_URL}/project/staff/v1/_search?tenantId=&limit=&offset=` with `{"RequestInfo": …, "ProjectStaff": {"staffId": ["<uuid>"]}}` gives the project IDs.
2. `POST {PROJECT_URL}/project/v1/_search?tenantId=&limit=&offset=` with `{"RequestInfo": …, "Projects": [{"id": "<id>", "tenantId": "<tenant>"}]}` gives each project. Keep those whose `referenceID` equals the campaign number. If none is left, return 403.
3. The boundary is allowed if a kept project's `address.boundary` equals it, or equals the `facility_code` stored for it in `insights`. Otherwise return 403.

**Errors.** Always this shape: `{"Errors": [{"code": "REASON_REQUIRED", "message": "A reason is needed to reject"}]}`. FastAPI's own validation errors must be converted to it.

| HTTP | Code | When |
|---|---|---|
| 400 | `INVALID_REQUEST` | A field is missing, blank, too long or of the wrong type |
| 400 | `REASON_REQUIRED` | A reject without a reason |
| 401 | `UNAUTHORIZED` | The token is missing, wrong or expired |
| 403 | `FORBIDDEN` | Wrong role, campaign or boundary |
| 404 | `BOUNDARY_NOT_FOUND` | The campaign has a finished run, but this boundary is not in `insights` |
| 404 | `INSIGHT_NOT_FOUND` | No triggered insight has this ID in this tenant |
| 409 | `ALREADY_DECIDED` | A different decision is already saved for this rule version |
| 409 | `DECISION_REQUIRED` | A suggestion before a decision |
| 503 | `SERVICE_UNAVAILABLE` | Postgres, the user service or the project service does not answer |

## API 1: get insights

`POST /insights/v1/_search`

```json
{
  "RequestInfo": { "authToken": "<token>" },
  "campaignNumber": "CMP-SAMPLE",
  "boundaryCode": "CS1"
}
```

| Field | Required | Meaning |
|---|---|---|
| `campaignNumber` | Yes | `referenceID` of the project selected in the app |
| `boundaryCode` | Yes | The boundary selected in the app: a health facility or one carré |

Response, 200:

```json
{
  "campaignNumber": "CMP-SAMPLE",
  "boundaryCode": "CS1",
  "campaignDay": 3,
  "generatedAt": 1797940800000,
  "meetingAt": 1797944400000,
  "insights": [
    {
      "id": "5b0c6a52-6d0e-4a57-9a53-0f1a6a1f2c01",
      "severity": "HIGH",
      "boundaryCode": "C28",
      "locality": "Carré 28",
      "team": "Team 07",
      "issue": "10 or more refusals today",
      "evidence": {
        "summary": "18 refusals today",
        "actual": "18",
        "unit": "refusals today",
        "threshold": "Threshold 10",
        "context": "54 since day 1"
      },
      "action": "Send the social mobiliser tomorrow morning",
      "daysFlagged": 2,
      "rules": [
        {
          "insightId": "5b0c6a52-6d0e-4a57-9a53-0f1a6a1f2c01",
          "ruleId": "R03",
          "ruleVersion": 1,
          "summary": "18 refusals today",
          "decision": null
        },
        {
          "insightId": "c1d7f3a8-2f64-4c0b-8f4e-7a90b3e5d202",
          "ruleId": "R04",
          "ruleVersion": 2,
          "summary": "54 refusals since day 1",
          "decision": "REJECTED"
        }
      ]
    }
  ]
}
```

Texts and numbers above are made up.

Steps:

1. Check the login and that the user has a project in this campaign.
2. Find the campaign's newest `insights_run` with status `SUCCESS` or `PARTIAL`, by `started_at`. If there is none, return 200 with `campaignDay`, `generatedAt` and `meetingAt` as `null` and `insights` as `[]`.
3. Check boundary access.
4. Read `insights_cards` for the tenant, campaign and that run's `campaign_day`, where `facility_code` or `boundary_code` equals the requested code.
5. Sort by `severity_rank`, then `card_days_flagged` (highest first), `locality`, `rule_id`.
6. Add this supervisor's decision to each entry in `rules`, from `insights_decision`.

| Response field | Source |
|---|---|
| `campaignDay`, `generatedAt`, `meetingAt` | The run: `campaign_day`, `finished_at`, `meeting_at` |
| `id`, `severity`, `boundaryCode`, `locality`, `team`, `issue`, `action` | Card columns `id`, `severity`, `boundary_code`, `locality`, `team`, `issue`, `action` |
| `evidence` | `evidence_summary`, `value`, `evidence_unit`, `evidence_threshold`, `evidence_context`. An empty context becomes `null` |
| `daysFlagged` | `card_days_flagged` |
| `rules` | The card's `evidence` list, with its `id` renamed to `insightId` |
| `rules[].decision` | `ACCEPTED`, `REJECTED` or `null` |

What the app does with it:

- `decision` is `null`: show Accept / Reject for that rule. Otherwise show Suggest.
- `campaignDay` is `null`: show "not ready yet". `insights` is empty but `campaignDay` is set: show "no issues".
- Before today's run finishes, the newest run is an earlier day's. The app shows `campaignDay` and `generatedAt` so this is clear.

## API 2: accept or reject

`POST /insights/v1/decision/_create`

```json
{
  "RequestInfo": { "authToken": "<token>" },
  "insightId": "5b0c6a52-6d0e-4a57-9a53-0f1a6a1f2c01",
  "decision": "REJECTED",
  "reason": "The mobiliser already went yesterday"
}
```

| Field | Required | Meaning |
|---|---|---|
| `insightId` | Yes | `rules[].insightId` from API 1, not the card's `id` |
| `decision` | Yes | `ACCEPTED` or `REJECTED` |
| `reason` | For a reject | 1 to 1000 characters after trimming. For an accept, ignore it and store `null` |

Response, 200:

```json
{
  "decision": {
    "insightId": "5b0c6a52-6d0e-4a57-9a53-0f1a6a1f2c01",
    "ruleId": "R03",
    "ruleVersion": 1,
    "decision": "REJECTED",
    "reason": "The mobiliser already went yesterday",
    "decidedAt": 1797942000000
  }
}
```

Steps:

1. Find the triggered row in `insights` by ID and tenant. Take the campaign, rule and version from it, never from the body.
2. Check access to the row's `boundary_code`.
3. Insert with `ON CONFLICT DO NOTHING`, so two calls at the same moment cannot both save.
4. If a row was already there: same decision and reason, return it with 200, so a retry after a lost connection is safe. Anything different, return 409 `ALREADY_DECIDED`.

An insight from an earlier day or an older rule version is still accepted. It is saved against that insight's own version.

After a 200 or a 409, the app calls API 1 again: the same rule can be on several cards.

## API 3: suggest

`POST /insights/v1/suggestion/_create`

```json
{
  "RequestInfo": { "authToken": "<token>" },
  "id": "0e8f1c52-93a1-4f0c-8f5d-2b6f6a7c9d11",
  "insightId": "5b0c6a52-6d0e-4a57-9a53-0f1a6a1f2c01",
  "suggestion": "Send the religious leader with the team"
}
```

| Field | Required | Meaning |
|---|---|---|
| `id` | Yes | UUID made by the app, new for each suggestion and reused on a retry |
| `insightId` | Yes | `rules[].insightId` from API 1 |
| `suggestion` | Yes | 1 to 1000 characters after trimming |

Response, 200:

```json
{
  "suggestion": {
    "id": "0e8f1c52-93a1-4f0c-8f5d-2b6f6a7c9d11",
    "insightId": "5b0c6a52-6d0e-4a57-9a53-0f1a6a1f2c01",
    "ruleId": "R03",
    "ruleVersion": 1,
    "suggestion": "Send the religious leader with the team",
    "suggestedAt": 1797942300000
  }
}
```

Steps:

1. Find the insight and check access, as in API 2.
2. If this supervisor has no decision for that campaign, rule and version, return 409 `DECISION_REQUIRED`.
3. Insert with `ON CONFLICT (id) DO NOTHING`. If the ID exists for the same supervisor, insight and text, return the saved row with 200. Otherwise return 400 `INVALID_REQUEST`.

## Tables

```sql
CREATE TABLE IF NOT EXISTS insights_decision (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  campaign_number text NOT NULL,
  rule_id text NOT NULL,
  rule_version int NOT NULL,
  insight_id uuid NOT NULL REFERENCES insights,   -- the card the supervisor was looking at
  decision text NOT NULL CHECK (decision IN ('ACCEPTED', 'REJECTED')),
  reason text,
  decided_by text NOT NULL,                       -- user uuid from the login
  decided_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, campaign_number, rule_id, rule_version, decided_by),
  CHECK (decision = 'ACCEPTED' OR length(trim(coalesce(reason, ''))) > 0)
);

CREATE TABLE IF NOT EXISTS insights_suggestion (
  id uuid PRIMARY KEY,                            -- made by the app, so a retry is safe
  tenant_id text NOT NULL,
  campaign_number text NOT NULL,
  rule_id text NOT NULL,
  rule_version int NOT NULL,
  insight_id uuid NOT NULL REFERENCES insights,
  suggestion text NOT NULL CHECK (length(trim(suggestion)) > 0),
  suggested_by text NOT NULL,
  suggested_at timestamptz NOT NULL DEFAULT now()
);
```

API 1 reads `insights_decision`. The feedback report for the campaign manager, not built yet, will read both.

## Tests

Add `tests/test_api.py`. Use a real test Postgres, made-up data, and fake user and project services. Each line is at least one test:

- [ ] A facility code returns all its carrés; a carré code returns only that carré
- [ ] Cards come in the stated order, with both rules on a grouped card
- [ ] No finished run gives nulls and `[]`; a finished run with nothing triggered gives a `campaignDay` and `[]`
- [ ] A failed run today still returns the last good run
- [ ] Accept without a reason works; reject without a reason, or with only spaces, gives 400
- [ ] After a decision, API 1 shows it on every card with that rule version, and on the next day
- [ ] A new version of the rule gives `decision: null` again; other rules keep their decision
- [ ] A second supervisor still gets `null`
- [ ] The same decision twice gives 200 and one row; the opposite decision gives 409
- [ ] Two different decisions sent at the same moment save one row
- [ ] On a grouped card, deciding on one rule leaves the other `null`
- [ ] A suggestion before the decision gives 409; after it, two suggestions save two rows
- [ ] The same suggestion ID sent twice saves one row
- [ ] No token or a bad token gives 401
- [ ] Wrong role, another campaign or another facility gives 403 on all three APIs
- [ ] A changed `RequestInfo.userInfo` does not change who is recorded
- [ ] Every error has the `Errors` shape
- [ ] A missing setting stops the start with its name
