# The report spec

One report as plain JSON. The app saves it, the share service sends it, the export service draws it.

```json
{ "id": "", "title": "", "subtitle": "", "campaign": "", "audience": "internal | partner",
  "filters": [{ "dimension": "", "op": "eq", "value": "" }],
  "sections": [{ "id": "", "title": "", "note": "", "show": "kpi | bar | line | table | map | text", "query": {}, "text": "" }],
  "theme": "", "createdBy": "", "createdAt": "" }
```

- A `query` names measures and dimensions from `app/packs/campaign/pack.yaml`. It never holds SQL.
- `POST /render` on the export service takes `{ spec, format }` and returns the file. `GET /formats` lists the formats.
- The share service has the rest: `services/share/API.md`.

## The catalogue

`app/catalogue/catalogue.json` explains the data in plain words: things, how they link, measures, questions and ready-made reports. `app/catalogue/build.mjs` makes it. `availability: "now"` means that the query runs on the made-up data.

## Demo people

The headers `X-Demo-Role` and `X-Demo-Person` name a made-up person: `national`, `state`, `district`, `supervisor`, `partner`, `analyst`. This is a simulation and protects nothing. A real sign-in is a Keycloak token, and a token always wins.
