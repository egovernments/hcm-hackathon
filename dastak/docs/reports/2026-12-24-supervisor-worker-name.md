# Supervisor page: label for visits with no worker (#315)

Cards with no worker id (the phone sends none yet) now read "Worker not set",
from `unnamedWorker` in `config/supervisor-flags.json`. No name is invented.

- Display only: nothing is stored with the visit, and there is no "Call
  worker" button.
- A real worker id still shows as "Worker <id>".

Lint, typecheck and `npm test` pass. Not checked on the deployed sandbox.
