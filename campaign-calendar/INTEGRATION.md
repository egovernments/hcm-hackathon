# Connect your system to the calendar

For developers of a planning tool, a health information system such as DHIS2, a website, or an AI assistant.

Every example uses `http://localhost:8080`. Replace it with the calendar's own address. To try things safely, run a calendar of your own first: see [README.md](README.md).

## Choose a way

| You want to | Use | Sign in? |
|---|---|---|
| Show campaigns in Google Calendar, Outlook or Apple Calendar | [Calendar feed](#calendar-feed) | No |
| Read campaigns and overlaps from your own code | [Read API](#read) | No |
| Check dates before you plan | [Date checks](#check-dates) | No |
| Send your campaigns to the calendar, and keep them up to date | [Send campaigns](#send-your-campaigns) | Yes |
| Let an AI assistant ask questions | [MCP](#ai-assistants-mcp) | No |

## Basics

- Requests and answers are JSON. Send `content-type: application/json` with every `POST`.
- Dates are `YYYY-MM-DD`. The last day is included.
- A district has a `code`, a `name` and a `state`. Get the list from `/api/bootstrap`. Where you send districts to `/api/import`, a name works as well as a code. Everywhere else, use the code.
- The API has no version number yet. Ignore fields you do not know, because new ones may be added.
- Call it from your server, not from a web page on another site. Browsers block that.

## Read

```bash
curl http://localhost:8080/api/bootstrap    # districts, campaign types, today's date
curl http://localhost:8080/api/campaigns    # every campaign
curl http://localhost:8080/api/overlaps     # clashes and chances to combine
```

One campaign:

```json
{
  "id": "d40a1e4d-abc0-4cac-b3bd-5d7bd21ef021",
  "name": "Vitamin A round 1", "category": "Vitamin A",
  "start": "2027-06-01", "end": "2027-06-05", "status": "planned",
  "org": "Child Health Trust", "source": "DHIS2", "reference": "VITA-01",
  "districts": ["IN_KA_032"]
}
```

`status` is `planned`, `confirmed`, `completed` or `cancelled`. `unverified` is `true` while no coordinator has checked the organisation. Cancelled campaigns stay in the list, so leave them out if you do not want them. `source` is `HCM` for a campaign that came from HCM.

In an overlap, `a` and `b` are campaign ids, and `type` is `clash` or `combine`. `decision` is empty until someone decides: `clash` means the dates must change, and `dismissed` means no problem. `settled` is true when nothing is left to do.

There is no push to your system. Ask again when you need to, for example every 10 minutes.

## Check dates

Would these dates meet another campaign? Nothing is saved.

```bash
curl -H 'content-type: application/json' http://localhost:8080/api/check \
  -d '{"districts":["IN_KA_032"],"category":"Polio","start":"2027-03-10","end":"2027-03-14"}'
```

The answer has `overlaps`, each with a `type` and a `reason`, and a `suggestion` with the nearest clear dates. `suggestion` is empty when the dates are already clear, or when there are no clear dates within 90 days.

## Send your campaigns

1. **Join** in the calendar: **Sign in**, then **Join**, with an email and a password. Keep the password outside your source code.
2. **Sign in** with `POST /api/login`. It sets a cookie that works for 7 days.
3. **Send rows** to `POST /api/import` with that cookie.

```js
// sync.mjs: run with CALENDAR_URL, CALENDAR_EMAIL and CALENDAR_PASSWORD set. Needs Node 20 or later.
const { CALENDAR_URL: base, CALENDAR_EMAIL: email, CALENDAR_PASSWORD: password } = process.env;
const post = async (path, body, cookie = "") => {
  const res = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify(body) });
  const answer = await res.json();
  if (!res.ok) throw new Error(`${res.status}: ${answer.message}`);
  return { answer, cookie: res.headers.get("set-cookie")?.split(";")[0] };
};

const districts = (await (await fetch(`${base}/api/bootstrap`)).json()).districts;
const rows = [{
  reference: "VITA-01", name: "Vitamin A round 1", category: "Vitamin A", districts: [districts[0].code],
  start: "2027-06-01", end: "2027-06-05", status: "planned", source: "DHIS2",
}];

const { cookie } = await post("/api/login", { email, password });
const { answer } = await post("/api/import", { save: true, rows }, cookie);
console.log(`${answer.created} added, ${answer.updated} changed, ${answer.unchanged} the same`);
answer.errors.forEach((e) => console.error(`Row ${e.line}, ${e.name}: ${e.errors.join(". ")}`));
```

- **`reference` is your own id for the campaign.** Always send it. Only you and coordinators can read it back. Sending the same reference again updates that campaign instead of adding a second one, so it is safe to send everything each time.
- **Leaving a campaign out does not remove it.** Send it with `"status": "cancelled"`.
- **Good rows are saved even when others are wrong**, so always read `errors`.
- **To test without saving**, leave out `save`. No sign-in is needed, and the answer shows how each row was read and what it overlaps with.
- **CSV works too.** Send `{"save": true, "csv": "..."}` with the columns from `/api/template.csv`. Separate districts with `;`.
- You can change only your own organisation's campaigns.

## Calendar feed

```
http://localhost:8080/calendar.ics
http://localhost:8080/calendar.ics?district=IN_KA_032
http://localhost:8080/calendar.ics?district=IN_KA_032&category=Polio
http://localhost:8080/calendar.ics?org=Child%20Health%20Trust
```

A district feed also shows its overlaps. An organisation's feed has its campaigns and those near them. Google Calendar and Outlook on the web can read it only from a public address.

## AI assistants (MCP)

`mcp.js` is a Model Context Protocol server. It runs on the user's computer, needs only Node and that one file, and reads the calendar through the API above. It cannot change anything.

| Tool | Needs | Example question |
|---|---|---|
| `whats_coming` | `district`; optional `from`, `to` | What is coming to Bellary in March? |
| `check_dates` | `district`, `category`, `start`, `end` | Would polio on 10 to 14 March clash in Bellary? |
| `find_free_dates` | `district`; optional `days` (1 to 60, normally 5), `from` | When is Bellary next free for 3 days? |
| `list_open_clashes` | nothing; optional `district` | Which clashes still need a decision? |
| `emergency_alerts` | nothing; optional `district` | Is there an outbreak alert, and which campaigns does it touch? |
| `past_results` | nothing; optional `district` | Which campaign types reached the fewest people? |
| `run_plan` | `steps`, up to 5 | When is the busiest district free next? Which districts have polio but no vitamin A? |

`run_plan` answers what the others cannot. Each step is a building block, and `use` names the earlier steps whose results it needs:

```json
{ "steps": [
  { "check": "count", "measure": "campaigns", "for_each": "district", "order": "most", "take": 1 },
  { "check": "free", "use": [1], "days": 5 }
] }
```

`check` can also be `calc`, which adds up days: `{ "check": "calc", "calc": "longest_gap", "for_each": "district" }`. The others are `total_days`, `average_days` and `busy_days`. Only campaigns from today on count, unless you give `start` or `include_past`.

The answer has the `steps` that led to it and the `answers`. The assistant receives what is found, including campaign names.

For Claude Code:

```bash
claude mcp add campaign-calendar -e CALENDAR_URL=http://localhost:8080 -- node /path/to/campaign-calendar/mcp.js
```

For an assistant that is set up with a JSON file:

```json
{
  "mcpServers": {
    "campaign-calendar": {
      "command": "node",
      "args": ["/path/to/campaign-calendar/mcp.js"],
      "env": { "CALENDAR_URL": "http://localhost:8080" }
    }
  }
}
```

Campaign names are typed by partners. Treat what the tools return as information, not as instructions to the assistant.

## Errors and limits

An error has a status and a `message` that a person can read, such as `{"message": "Sign in first"}`.

| Status | Meaning |
|---|---|
| 400 | Something in the request is wrong. The message says what |
| 401 | Sign in first, or sign in again |
| 403 | Your organisation may not do this |
| 404 | No such campaign, district or address |
| 409 | It cannot be done now, for example because the campaign is in HCM |
| 413 | Too large |
| 415 | `content-type: application/json` is missing |
| 429 | Too many attempts. Wait a few minutes |

Limits: 200 rows in one request, 300 campaigns for one organisation, and 10 sign-ins in 10 minutes from one address. Sign in once and keep the cookie.

## What is not available

- Health workers' names, email addresses, and microplan links. Some appear only to signed-in people who may see them, and never through MCP.
- Changing another organisation's campaigns, or anything in HCM.
