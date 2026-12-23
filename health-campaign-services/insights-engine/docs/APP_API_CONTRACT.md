# App API contract: supervisor insights

What the insights page in the field app needs from the backend. How it is built is up to whoever builds it: service, engine, tables, paths and error codes. Field names can change too; just tell the app side.

## Rules

1. A supervisor accepts or rejects **once per rule per version**, in a campaign. It is final, and it applies to every card with that rule version.
2. When a rule's version changes, the supervisor is asked again.
3. A reject needs a reason.
4. A suggestion can be sent any time after accepting or rejecting, more than once.
5. A card can hold more than one rule. Each rule is decided separately.
6. Cards keep coming after a decision.
7. The supervisor is identified by the login token, and sees only their own boundaries.

## 1. Get insights

`POST /insights/v1/_search`

```json
{ "campaignNumber": "CMP-SAMPLE", "boundaryCode": "CS1" }
```

`boundaryCode` is the boundary the supervisor selected in the app.

```json
{
  "campaignDay": 3,
  "generatedAt": 1797940800000,
  "insights": [
    {
      "id": "card-1",
      "severity": "HIGH",
      "locality": "Carré 28",
      "team": "Team 07",
      "issue": "10 or more refusals today",
      "evidence": "18 refusals today (threshold 10)",
      "action": "Send the social mobiliser tomorrow morning",
      "daysFlagged": 2,
      "rules": [
        { "insightId": "insight-1", "ruleId": "R03", "ruleVersion": 1, "decision": null },
        { "insightId": "insight-2", "ruleId": "R04", "ruleVersion": 2, "decision": "REJECTED" }
      ]
    }
  ]
}
```

- Most severe first.
- `decision` is this supervisor's own. `null`: the app shows Accept / Reject. Otherwise it shows Suggest.
- The app must be able to tell "no issues today" from "today's list is not ready yet".

## 2. Accept or reject

`POST /insights/v1/decision/_create`

```json
{ "insightId": "insight-1", "decision": "REJECTED", "reason": "The mobiliser already went yesterday" }
```

`decision` is `ACCEPTED` or `REJECTED`. A second decision on the same rule version is refused.

## 3. Suggest

`POST /insights/v1/suggestion/_create`

```json
{ "insightId": "insight-1", "suggestion": "Send the religious leader with the team" }
```

Refused if the supervisor has not decided on that rule version yet.

## Good to know

- The app adds `RequestInfo` with the login token to every body.
- Rule 1 needs a version for each rule. Today `insights-engine` stores that; `recommendation-engine` stores one version for the whole ruleset.
- Open: is the reject reason free text, a reason code, or both? The penalty calculation in `recommendation-engine` reads codes.
