# Dastak — three server fixes

**2026-12-22 · branch `s1-server` · not pushed**

> **`npm run test:hcm` against the sandbox: 63 passed, 0 failed.** The first
> live run failed and exposed a fault in the duplicate fix, now corrected. The
> **deployed app has not been tested**: it needs a redeploy.

| Fix | Sandbox | Deployed app |
|---|---|---|
| Duplicate check | pass: `possible_match` 55 ms, 100 m south `clear` 48 ms | **not tested** |
| Database TLS | **not tested**: `DATABASE_URL` is not set locally (passes against a fake self-signed Postgres) | **not tested** |
| `confirm` refuses a blocking gap | pass (fixture client through the real route, by design) | **not tested** |

## Live runs

| Run | Result | What happened |
|---|---|---|
| 1 | 59 passed, 3 failed | A household member write timed out. The two duplicate checks after it answered "couldn't check". |
| 2 | 61 passed, 1 failed | 100 m south answered "couldn't check". |
| 3, after the fix below | **63 passed, 0 failed** | |

**The fault.** Every check in a cell with nothing learned started its own
unscoped scan. Timed on the sandbox, the scoped search then took:

| Scans running at once | Scoped search |
|---|---|
| none | about 50 ms |
| one | 110 to 190 ms |
| two | usually 3 to 7 s, past the 1.8 s budget |

Only one scan now runs at a time. A repeated sequence of ten back-to-back
checks had three or four failures in two runs before the change, and none after.

This limits only this server's own scans. I assume, but did not measure, that
heavy load from others on the shared server could still cause "couldn't check".

The run 1 failures happened while the sandbox was stalling on a write. The
door check there ran with no earlier scan of ours in flight, so the fault above
does not explain it; the cause is not established.

**Records written.** One new closed household, `H-2026-12-22-20413697`, with
its head, member, beneficiary and task (`dastak-s1-smoke-0001-dup-*`), at
`12.933, 77.6245`. Everything else was already present from earlier runs.

## 1. Duplicate check

**What was wrong.** The brain returns `boundaryCode: ''` and the write path did
not fill it, so households confirmed or skipped through the app were filed with
no locality. Such a household can never teach a boundary hint, and neither can
an empty patch of ground, so checks there stayed on the 5.5 s search for good.

The existing code already learned from a search that finished after the budget.
That behaviour is kept and now has a test. I could not reproduce the deployed
failure without sandbox access, so the cause above comes from reading the code.

**What changed.**
- `kb.json`: `boundaryCode` = `IN_KA_001_001_001_0001`.
- Visits and skips with no boundary are filed under it.
- Every check searches it, plus any learned hints. The unscoped search only
  runs in the background.
- A failed scoped search with no match now says "couldn't check". Before, it
  said "clear".

**What to expect when testing.**
- The `test:hcm` household at `12.9716, 77.5946` is filed under a different
  boundary (`IN_KA_020_…`). The first check there says **clear**; a check a few
  seconds later should say `possible_match`.
- Households filed through the app before this fix have no boundary and will
  not be found. Nothing was updated in HCM.
- Test with a household under the campaign boundary, such as the new one at
  `12.933, 77.6245`.

## 2. Database

`pg` lets the parsed connection string override the `ssl` option, and reads
`sslmode=require` as "verify the certificate". The earlier
`rejectUnauthorized: false` was therefore discarded. The `ssl*` parameters are
now removed from the URL first.

Against a local fake Postgres with a self-signed certificate, the old code
failed with the deployed app's error whenever the URL carried an `sslmode`; the
new code connects. `sslmode=verify-full` is **no longer honoured**.
`sslmode=disable` still is.

## 3. Blocking gaps

It did **not** refuse: `confirm` never looked at `gaps` or `allClear`, and the
new test showed a child with no age being accepted. It now answers `422` and
writes nothing to HCM or the local store:

```json
{ "visitId": "…", "error": "visit not filed: a blocking gap is still open",
  "spoken": "…first line…", "blockers": ["…"] }
```

The web app has no confirm call yet. When it does, it should speak `spoken`.

## To finish

Redeploy, then check:

1. `/api/health`: database `ok`.
2. A duplicate check at `12.933, 77.6245`: `possible_match` in under 2 s.
3. A check at `12.9321, 77.6245`: `clear`.

Commits: `6018e5b` (database), `7846670` and `2fcb766` (confirm), `fb65bfd`
and `f00cedd` (duplicate check).
