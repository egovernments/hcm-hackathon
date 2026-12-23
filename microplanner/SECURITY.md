# Security and privacy

## Rules we follow

| Rule | How it is enforced |
|---|---|
| No secrets in the repo | `.env` is gitignored; `.env.example` holds placeholders and the local Docker database only. CI runs a gitleaks secret scan. |
| Secrets never printed | `ANTHROPIC_API_KEY`, `MP_DATABASE_URL` and `MP_TEST_DATABASE_URL` are `SecretStr`: they show as `**********` in logs and reprs (tested). Startup errors name the host and port, never the password. |
| No personal data (D8) | Sheets hold counts per place, not people. Users are stored as HCM ids. The `X-User-Id` header must match `^[A-Za-z0-9_.:-]+$`, so names and e-mail addresses are refused (tested). |
| Synthetic data only | Fixtures in `tests/fixtures/` and the demo use the invented Test District. No real campaign data is committed. |
| Input validated at the boundary | Request bodies forbid unknown fields; names, notes, codes and ids have length limits and code-shaped patterns (tested). |
| No SQL built from input | All queries go through SQLAlchemy with bound parameters. The one f-string SQL (`recreate_database`) only accepts names matching `*_test` / `*_demo`. |
| Errors don't leak internals | Validation errors name the field and the rule but never echo the rejected value (tested). Domain errors return a short message; unexpected errors return FastAPI's generic 500; HCM failures return "The HCM request failed" and are logged server-side only. |
| History can't be rewritten | `change_log` refuses `UPDATE` with a database trigger (tested). |
| Dependencies checked | CI runs `pip-audit` on the locked versions. Ruff's `S` (bandit) rules run on every change. |

## Known gaps (accepted for now)

| Gap | Impact | Mitigation now | Fixed in |
|---|---|---|---|
| **No authentication.** The caller's id comes from the `X-User-Id` header, trusted as sent | Anyone who can reach the API can act as any user id, and read or decide any plan of this tenant | Run only on a local machine or a private network. Plans of other tenants answer 404. Never expose the API publicly before L8 | L8: take the user from the HCM auth token and check roles |
| No per-user permissions (who may decide issues, who may finalise) | Any user of the tenant can decide any issue | Every decision is logged with the user id in `change_log`, so it can be traced | L8, with HCM roles |
| No rate limiting, CORS settings or upload limits yet | A web page on another site can't call the API from a browser (no CORS headers, and the JSON body and `X-User-Id` header force a preflight); uploads don't exist yet | No uploads in L0 | L1 adds upload size and type limits |
| The local Docker database uses a fixed dev password (`docker-compose.yml`, `.env.example`, CI) | None outside a developer machine: the container listens on localhost only and holds synthetic data | Never reuse it for a shared or hosted database | — |

## If a secret leaks

1. Rotate or revoke it first (Anthropic console, database password). Deleting the line does not make it safe.
2. Remove it from the code, and from history where possible.
3. Tell the team, and note it here with the date.
