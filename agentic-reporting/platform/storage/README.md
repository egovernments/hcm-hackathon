# Storage: files, signed links and the Parquet page

SeaweedFS holds the files. A small service decides who gets a link. Made-up data only.

| What | Address | Who |
|---|---|---|
| S3 | http://127.0.0.1:8522 | services with a key; people only through signed links |
| SeaweedFS screen | 127.0.0.1:8523, on this server only | local admin in `.env.seaweed` |
| Files service and the "Big files" page | http://127.0.0.1:8528 | Keycloak sign-in |
| Tasks: files made in the background, with a list | http://127.0.0.1:8542 | Keycloak sign-in; see `docs/CHAT-API.md` |

## Run

    ./setup.sh                             # keys, containers, buckets (safe to repeat)
    npm install && ./vendor.sh             # once: DuckDB for the browser, served from here
    node export.mjs                        # campaign data -> Parquet, about 30 s
    systemctl --user status hack-files     # the service (hack-files.service)
    curl http://127.0.0.1:8528/health   # health check
    npm test                               # about 15 s
    node test/page.mjs FILE.parquet        # the page in a real browser, with times and pictures in shots/

New campaign data: `../warehouse/refresh.sh check FILE.duckdb` says what it would change; `../warehouse/refresh.sh` does it.

## Who gets which file

`platform/access` decides. `lib/decide.mjs` turns its answer into one of three things:

1. **The stored file**, when the person may see every row and column in it.
2. **A filtered copy**, made on request and deleted after about 30 minutes, when they may see only part of it.
3. **No**, with the reason.

A Parquet file can't hide rows from whoever holds it, so the split is by state, table, campaign and cycle, and a file in a state's folder leaves out columns that nobody who may download it is allowed. Complete files for ClickHouse sit under `warehouse/`, which no person can get a link to.

**When the policy changes**, the service notices within 5 seconds. It deletes all filtered copies, refuses any table whose stored files hold a column that is no longer allowed, makes those files again and deletes the old ones. File names carry a mark for their list of columns, so links given out earlier find nothing. ClickHouse is separate: its columns are closed by `platform/access`, and a column that is now for nobody leaves it at the next `refresh.sh`.

## Tasks

The contract is `docs/CHAT-API.md`; the code is `lib/tasks.mjs`. It runs inside the files service, because browsers sign in there. Each task is a small private file in `state/tasks/`, with the report's text in it; sign-ins are only ever in memory. Files go to `reports/<tenant>/tasks/`, which no policy folder covers, so only `/tasks/:id/file` opens them.

It asks the file maker for a file with a false sign-in once a minute while there is work. If it gets one, nothing is made: that file maker would give everybody everything.

`node --test test/tasks.test.mjs` uses a stand-in file maker; `node test/tasks-real.mjs` uses a real one.

## What a signed link can't do

- It isn't tied to a person. Whoever has it can use it until it expires (15 minutes, from the policy).
- It can't be called back one at a time. Deleting the object, or changing the key, stops it.
- We log who asked for each link (`state/audit.jsonl`, without signatures). We don't know who opened it.
- An upload link accepts only the exact size it was made for. A checked file is moved first, so the link can't change it later.
- Partner copies are not made yet: the policy gives partners no dataset folder.

## SeaweedFS: what is true (checked 21 December 2026, version 4.59)

| Question | Answer |
|---|---|
| Signed requests and links | Yes. [S3 API](https://github.com/seaweedfs/seaweedfs/wiki/Amazon-S3-API) |
| A key per user, limited to buckets | Yes. [S3 credentials](https://github.com/seaweedfs/seaweedfs/wiki/S3-Credentials) |
| Bucket policies | Yes. [Bucket policies](https://github.com/seaweedfs/seaweedfs/wiki/S3-Bucket-Policies) |
| Keycloak (OIDC) and short-lived keys (STS) on S3 | Yes, in the open version. [OIDC](https://github.com/seaweedfs/seaweedfs/wiki/OIDC-Integration). Read only; we don't use it |
| Keycloak sign-in to the admin screen | Enterprise only. [Admin UI OIDC](https://github.com/seaweedfs/seaweedfs/wiki/Admin-UI-OIDC) |

It fits here: one container, about 70 MB of memory at rest, and the access choice is made in our service anyway. The nearest alternative, [MinIO](https://github.com/minio/minio), stopped publishing free binaries in October 2025 and is no longer developed in the open. We did not check Garage or RustFS. This is one server with one copy of each file: no backup, no failover, no HTTPS.

## Limits

- A brought-in file can be 1.5 GB, 3 GB per person, and is deleted after 7 days.
- Column types ("looks like a place") are guesses from names and the first 20,000 rows.
- "Send to Superset" is written but has never run. It needs a Superset account of its own in `.env.superset` (`SUPERSET_USER`, `SUPERSET_PASSWORD`); until then the page doesn't offer it.
- "Make a report" gives a report file in the bridge's format with the answer inside. It fits the bridge's schema. The bridge has no address that takes such a file yet, so a person can't open one there. Its cover also describes the campaign database (campaign, "data up to"), not the file.
- `ALLOW_TEST_TOKENS=yes` lets the tests' tokens in. Turn it off for real use.
