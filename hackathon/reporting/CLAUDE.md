# Instructions for Claude in this folder

Read `docs/RULEBOOK.md` before any change. It wins over `plan.md` and `plan/`. Design: `docs/DESIGN.md`. Build order: `docs/PLAN.md`. Threats and privacy: `docs/SECURITY.md`.

Top rules:

- Identity and scope come from the server side only; a request can only narrow scope; no scope means deny.
- The model proposes, the server enforces. The model writes no SQL and sees no rows.
- Change the contract first, then the code. Nothing configurable is fixed in code.

1. For the older Python prototype, read `plan.md` and `plan/00-shared-context.md`, then only the plan file for your user's role.
2. Do not assume. If something is listed under "To confirm", or is missing, ask the user.
3. This repository is public. Never commit credentials, hostnames, campaign numbers, real figures, record values or personal data.
4. Never read individual beneficiary records. Use table structures and aggregated totals.
5. Use a read-only database account for application code.
6. Change the shared contracts only after the people who depend on them agree.
7. Commit or push only when your user asks. Keep commits small and focused, and add an entry to `CHANGELOG.md` with every change.
