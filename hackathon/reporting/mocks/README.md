# Report service mock

Prism serves `../openapi/report-service.yaml` and answers every call with the examples in the contract.
What each screen should call is in `../docs/UI-INTEGRATION.md`.

## Start and stop

Run from the repository root.

- Start: `docker compose -f hackathon/reporting/mocks/docker-compose.yml up -d`
- Stop: `docker compose -f hackathon/reporting/mocks/docker-compose.yml down -v`
- It listens on `127.0.0.1:4010` only.

## Three things to know

| Topic | Mock | Real service |
|---|---|---|
| Base URL | `http://localhost:4010` | Gateway address + `/report-service/v1` |
| `auth-token` header | Required, any value | The user's token |
| Data | Fixed examples; nothing is saved | Live |

- Keep the base URL in one setting in the UI, so only that value changes later.
- Without the `auth-token` header the mock answers 401.
- A body that does not match the contract gets a 400 with the normal error shape. The code in it is a fixed example.

## Sample calls

```bash
curl -s -X POST http://localhost:4010/meta/context/_search \
  -H 'Content-Type: application/json' -H 'auth-token: mock-token' \
  -d '{"RequestInfo":{"apiId":"hcm-report-ui"},"criteria":{"tenantId":"demo"}}'

curl -s -X POST http://localhost:4010/reports/_get \
  -H 'Content-Type: application/json' -H 'auth-token: mock-token' \
  -H 'Prefer: example=failedRun' \
  -d '{"RequestInfo":{"apiId":"hcm-report-ui"},"tenantId":"demo","id":"11111111-2222-4333-8444-555555555555"}'

curl -s -X POST http://localhost:4010/reports/_preview \
  -H 'Content-Type: application/json' -H 'auth-token: mock-token' \
  -H 'Prefer: code=403' \
  -d '{"RequestInfo":{"apiId":"hcm-report-ui"},"spec":{"tenantId":"demo","contextId":"CMP-DEMO-01","templateCode":"COVERAGE_BY_BOUNDARY","format":"XLSX"}}'
```

## Pick an example or an error

| Want | Add this header |
|---|---|
| The first example | Nothing |
| A named example | `Prefer: example=<name>` |
| An error response | `Prefer: code=403` (or 400, 404, 409, 410, 500, 503 where the call lists it) |

- Example names are the keys under `examples:` in the contract.
- The mock does not read the request to choose an answer: the id you send is not the id you get back.

## Mark notifications as read

The mock saves nothing, so a notification marked as read comes back unread. `notifications.js` remembers it for the UI's dev server, until that server stops. In your own webpack configuration, only while it uses the mock:

```js
config.devServer.setupMiddlewares = (middlewares) => [
  ...require("<repository>/hackathon/reporting/mocks/notifications.js")(),
  ...middlewares,
];
```

Give the mock's address as the argument when it is not `http://127.0.0.1:4010`. Test: `node --test hackathon/reporting/mocks/notifications.test.js`.

## Check it

- Contract only: `python3 hackathon/reporting/mocks/check_mock.py --static`
- Live mock: `python3 hackathon/reporting/mocks/check_mock.py --wait`
- Needs `pip install pyyaml`. Exit code is non-zero on any failure.
- Not in CI: run both before every push.
