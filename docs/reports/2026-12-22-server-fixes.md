# Dastak — three server fixes

**2026-12-22 · branch `s1-server` · not pushed**

> All three are fixed and pass offline checks. **None has been run against the
> sandbox or the deployed app**: `HCM_URL` is empty in `dastak/.env`, and the
> sandbox only injects it into deployed services. `npm run test:hcm` therefore
> runs its 5 offline checks (all pass), then exits 1.

| Fix | Offline | Live |
|---|---|---|
| Duplicate check always searches the tenant boundary | 3 checks pass | **not run** |
| Database TLS | pass, plus a fake self-signed Postgres | **not run** (needs a redeploy) |
| `confirm` refuses a blocking gap | pass | not needed to prove the refusal |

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
- Test with a household under the campaign boundary. The new live check writes
  one `dastak-` household at `12.933, 77.6245` and checks it and a point 100 m
  south.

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

1. Add `HCM_URL` to `dastak/.env`, then run `npm run test:hcm`.
2. Redeploy, then check `/api/health` (database `ok`) and a duplicate check at
   `12.933, 77.6245` (`possible_match`, under 2 s).

Commits: `6018e5b` (database), `7846670` and `2fcb766` (confirm), `fb65bfd`
(duplicate check).
