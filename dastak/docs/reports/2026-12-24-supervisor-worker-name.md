# Supervisor page: made-up worker name (#315)

Cards read "Worker not recorded" because the phone sends no worker id. They now
show `unnamedWorker` from `config/supervisor-flags.json`, "Meera (demo)".

- Every visit with no id gets the same name. It is not stored with the visit.
- No "Call worker" button is added.
- Remove the setting once workers log in as themselves.

Lint, typecheck and `npm test` pass. Not checked on the deployed sandbox.
