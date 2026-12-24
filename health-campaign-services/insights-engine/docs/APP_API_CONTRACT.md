# App API contract: supervisor insights

What the field app sends and what it needs back. Bhaswat builds the APIs; how is up to him.

Every body also carries `RequestInfo` with the login token (`authToken`); the app adds it. The supervisor is identified by that token.

## 1. Get the list

`POST /insights/v1/_search`

**Body**

```json
{ "RequestInfo": { "authToken": "..." }, "campaignNumber": "CMP-SAMPLE", "boundaryCode": "CS1" }
```

`boundaryCode` is the boundary the supervisor selected in the app.

**Response**

```json
{
  "campaignDay": 3,
  "generatedAt": 1797940800000,
  "insights": [
    {
      "id": "card-1",
      "severity": "HIGH",
      "locality": "Carré 28",
      "team": "team_07",
      "issue": "10 or more refusals today",
      "evidence": "18 refusals today (threshold 10)",
      "action": "Send the social mobiliser tomorrow morning",
      "daysFlagged": 2,
      "rules": [
        { "insightId": "insight-1", "ruleId": "R03", "ruleVersion": 1, "evidence": "18 refusals today (threshold 10)", "action": "Send the social mobiliser tomorrow morning", "decision": null },
        { "insightId": "insight-2", "ruleId": "R04", "ruleVersion": 2, "evidence": "54 refusals since day 1 (threshold 15)", "action": "Visit the refusing families with a local leader", "decision": "REJECTED" }
      ]
    }
  ]
}
```

- `insights`: most severe first. `severity`: `CRITICAL`, `HIGH`, `MEDIUM` or `LOW`.
- `team`: the team's login name, not its id. Only a label; empty when the problem is about a place.
- `daysFlagged`: days in a row, including today. 1 = new today.
- `rules`: a card can hold more than one rule, and each is answered separately. So each needs its own `evidence` and `action`.
- `decision`: this supervisor's own answer: `null`, `ACCEPTED` or `REJECTED`. Show Accept and Reject whenever it is `null`. For the rule's own action, the answer applies to every card with that rule version, and a new version starts at `null` again. An action that the AI wrote is answered on its own card, so the next day's card starts at `null`.
- `campaignDay` is `null`: the list is not ready yet. `campaignDay` is set and `insights` is empty: no issues today.

## 2. Accept or reject

`POST /insights/v1/decision/_create`

**Body**

```json
{ "RequestInfo": { "authToken": "..." }, "insightId": "insight-1", "decision": "REJECTED", "reasonCode": "ALREADY_DONE", "reason": "The mobiliser already went yesterday" }
```

- `insightId`: the one inside `rules`, not the card's `id`.
- `decision`: `ACCEPTED` or `REJECTED`. Final: once per supervisor, rule and rule version in a campaign, or once per card when the AI wrote its action.
- `reasonCode` and `reason` (words) are only for a reject, which needs a reason. The app sends a code every time, and words for `OTHER`.
- Codes: `UNSUITABLE_ACTION`, `NO_RESOURCES`, `WRONG_TIME`, `INACCURATE_EVIDENCE`, `ALREADY_DONE`, `DUPLICATE`, `OUTSIDE_RESPONSIBILITY`, `OTHER_PRIORITY`, `OTHER`.

**Response**

```json
{ "decision": { "insightId": "insight-1", "ruleId": "R03", "ruleVersion": 1, "decision": "REJECTED", "reason": "The mobiliser already went yesterday", "decidedAt": 1797940800000 } }
```

## 3. Suggest something better

The app does not call this any more (24 Dec 2026).

`POST /insights/v1/suggestion/_create`

**Body**

```json
{ "RequestInfo": { "authToken": "..." }, "id": "suggestion-1", "insightId": "insight-1", "suggestion": "Send the religious leader with the team" }
```

- `id`: a UUID the app makes, so that sending twice saves it once.
- Allowed any time after accepting or rejecting that rule, as often as wanted.

**Response**

```json
{ "suggestion": { "id": "suggestion-1", "insightId": "insight-1", "ruleId": "R03", "ruleVersion": 1, "suggestion": "Send the religious leader with the team", "suggestedAt": 1797940800000 } }
```

## When a call fails

```json
{ "Errors": [{ "code": "ALREADY_DECIDED", "message": "you already answered this" }] }
```

| Status | `code` |
|---|---|
| 400 | `INVALID_REQUEST`, `REASON_REQUIRED` |
| 401 | `UNAUTHORIZED` |
| 403 | `FORBIDDEN` (not a supervisor, or not their boundary) |
| 404 | `BOUNDARY_NOT_FOUND`, `INSIGHT_NOT_FOUND` |
| 409 | `ALREADY_DECIDED`, `DECISION_REQUIRED` (suggested before answering) |
| 503 | `SERVICE_UNAVAILABLE` |
