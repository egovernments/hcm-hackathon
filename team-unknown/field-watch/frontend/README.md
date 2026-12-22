# FieldWatch supervisor page

A Streamlit page where supervisors see flags worth checking, open one, and move it to its next step.
It is a client of the Java engine in [`../engine`](../engine/README.md) and stores nothing itself. Python 3.9 or later.

## Run it

```sh
cd team-unknown/field-watch/frontend
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
```

Start the engine, then set the same access token here that the engine uses:

```sh
export FIELDWATCH_API_URL=http://localhost:8080   # this is the default
printf 'Token: '; read -rs FIELDWATCH_ACCESS_TOKEN; export FIELDWATCH_ACCESS_TOKEN
streamlit run app.py
```

Run it from this folder, so that `.streamlit/config.toml` is used.

| Variable | Use |
|---|---|
| `FIELDWATCH_API_URL` | Address of the engine. Use `https` unless it is on this machine |
| `FIELDWATCH_ACCESS_TOKEN` | Sent as `Authorization: Bearer`. Never written to a file, a log or the page |
| `FIELDWATCH_DEMO` | `1` shows made-up flags instead of the engine |

If the page says the service is not the engine, something else is using that port. The token is not sent to it.
Start the engine with another `PORT` and set `FIELDWATCH_API_URL` to match.

## Demo mode

```sh
FIELDWATCH_DEMO=1 streamlit run app.py
```

Shows four made-up flags, labelled as a demo throughout. Never present them as results. The engine is not contacted, and
changes are lost when the browser session ends. If the engine stops, the page shows an error; it never switches to demo
mode by itself.

## Tests

```sh
python -m pytest
```

They use a mocked API and need no engine or token.

## Good to know

- **There is no sign-in yet.** Everyone who can open the page acts with the same token, and the engine records every change
  as `demo-supervisor`. The page therefore listens on `localhost` only. Do not open it to a network before sign-in exists.
- Times are in UTC. The hourly chart uses the engine's campaign time zone, because the API gives hours without a zone.
- The list shows at most 1,000 flags and says how many there are in total.
- Evidence whose key suggests a name, GPS point or child data is hidden, as is nested evidence. The page says how many
  items it hid. Notes are shown as supervisors typed them, so the forms ask people not to write private details.
- A flag stays as you opened it until you press **Refresh** or change it. If someone else changed it first, your change is
  not saved and the latest version is loaded.
