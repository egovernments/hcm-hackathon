# Hackathon operations

Source of truth for teams, use cases and the dashboard.

| File | What it is |
|---|---|
| `usecases.yml` | The 11 use cases, with SPOC and SME panel |
| `teams.yml` | The 11 teams, members and their use-case claim |
| `scripts/build_pulse_data.py` | Reads teams.yml + recent commits, writes `docs/data.json` |
| `../docs/index.html` | The dashboard. Polls `data.json` every 3 minutes |
| `../.github/workflows/pulse.yml` | Rebuilds and deploys to GitHub Pages |

## Claim a use case

Open a PR editing your team's entry in `teams.yml`:

```yaml
- slug: your-team
  usecase: "04B"          # id from usecases.yml
```

Several teams may claim the same use case.

## Add your GitHub username

In the same PR, replace every `github: null` for your team:

```yaml
- { name: Jane Doe, github: janedoe-egov }
```

This is not optional. Commits by anyone with `github: null` cannot be matched to a
team, so the team shows zero activity on the dashboard no matter how much it ships.

## Regenerate the dashboard

```bash
python3 hackathon/scripts/build_pulse_data.py   # needs gh; writes docs/data.json
python3 -m http.server -d docs 8000             # then open localhost:8000
```

The deployed dashboard rebuilds automatically on every push to `main`, and on a
5-minute cron as a backstop. The page itself re-reads `data.json` every 3 minutes.
