# Deploy on the hackathon sandbox

One service, `flags`, built from this folder. It is separate from the microplanner, which uses the names `db`, `api` and `web`:
the two share no data, port or setting, and can be deployed in any order.

```
browser -> https://flags-<team>.hack.digit.org -> flags (FastAPI, the React dashboard and SQLite in one container)
```

This has been checked against the sandbox guide and the image is built and started by CI. It has **not** been run on the sandbox yet.

## Deploy

On the server, once:

```bash
cd anomaly-flags
cp deploy/flags.env.example deploy/flags.env && chmod 600 deploy/flags.env
openssl rand -hex 6                 # a PIN for DEMO_PIN in deploy/flags.env; give it to the team, not to Git
```

Then, and again for each new version:

```bash
git pull
hack-deploy flags --env-file deploy/flags.env
hack-logs flags
```

Open the printed address and sign in as `M-1`, `S-1` or `S-2` with the PIN. `https://<address>/api/health` answers without signing in.

## What to know

- **Every deployment starts the simulated day again.** The database is inside the container, so reviews, comments and rule changes are
  lost. Deploy before a demo, not during one. The team database of the sandbox is Postgres, which this service does not use.
- **Everyone with the address can reach the sign-in page.** The service therefore refuses to start on the sandbox with the built-in PIN
  or one shorter than 8 characters.
- **Finished HCM campaigns are not shown.** Their totals are not in Git or in the image, so only the simulated campaign appears.
- `DATABASE_URL` and `HCM_URL`, which the platform always sets, are not used. `PORT` is.
- AI and e-mail are off unless their lines are filled in. Whether the sandbox can reach the AI service and the mail server is not known.
- `TRUST_PROXY=1` expects the platform's proxy to set `X-Forwarded-For`. If it only adds to it, a visitor can pretend to be another
  address; the limit of 30 wrong PINs for each account still holds.

## If something is wrong

| What you see | Reason | Do |
|---|---|---|
| Stops with "DEMO_PIN" | It is missing or too short | Set it in `deploy/flags.env` and deploy with `--env-file` |
| The demo day is at its start again | A new container began with an empty database | Expected; see above |
| "Too many attempts" for everyone | `TRUST_PROXY` is not set | Deploy with the whole env file |
| No "Explain with AI" button | An AI line is missing, or the variables were replaced by a later `--env` | Deploy with the whole env file |

## Merging into the `niramaya` branch

`niramaya` took this branch once (pull request 351) and then reverted it in `13e6c860`. Git therefore treats the older files here as
deleted on purpose, and **a plain merge would drop most of this folder**. Undo the revert first:

```bash
git switch niramaya && git pull
git revert 13e6c860                       # brings the folder back as it was
git merge origin/niramaya-campaign-view   # then the newer work
git diff --stat origin/niramaya-campaign-view -- anomaly-flags    # must print nothing
```

Tried on 24 December against `niramaya` at `faf4e8e8`: no conflicts, and nothing outside `anomaly-flags/` changes except the workflow
`.github/workflows/anomaly-flags.yml`. The folder needs no change to work next to the microplanner.
