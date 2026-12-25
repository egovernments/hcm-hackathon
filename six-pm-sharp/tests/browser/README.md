# Browser checks

Each script opens the screens in Chrome, does what a supervisor or an administrator would do, and prints one
`PASS` or `FAIL` line per check. A script ends with a non-zero code when a check fails.

## Set up

    cd six-pm-sharp/tests/browser
    npm install          # playwright-core; it uses the Chrome already on the machine

Start the service first (see `service/README.md`). `<base>` below is its address, for example `http://localhost:8099`.

## Checks that need no login

| Script | What it checks | Command |
|---|---|---|
| `plan-check.js` | Day 0, Preparation and the plan page | `node plan-check.js <base> out main` |
| `std-check.js` | The standard set and the three levels of rule sets | `node std-check.js <base> out/std.png` |
| `frame-check.js` | Menu, headline, team plans, late-data versions | `node frame-check.js <base> out` |
| `rank-check.js` | The ranked list equals what the API returns | `node rank-check.js <base> out/rank.png` |
| `next-check.js` | Tomorrow's plan, team by team | `node next-check.js <base> out/next.png` |
| `camp-flow.js` | Campaign figures and day bars | `node camp-flow.js <base> out/camp.png` |
| `live-flow.js`, `real-flow.js` | During the day and End of day, start to finish | `node live-flow.js <base> out run1` |
| `joins-check.js` | Headings, button names and links between the pages | `node joins-check.js <base>` |
| `shots.js` | Pictures of every page at two widths and a comparison of two sets | `node shots.js take <base> out/a`, then `node shots.js compare out/a out/b` |
| `fresh-check.js` | An open page follows what somebody else stores, and keeps its place | `node fresh-check.js <base>` |
| `audit-crawl.js` | Every page and link, framed and unframed (read only) | `node audit-crawl.js <base> out/audit.json` |

`plan-check.js` and `std-check.js` pass on the sample data the service starts with. The others compare the screen
with the figures of the demonstration campaign, so they need the service connected to the campaign data.

## Checks that sign in

These read logins from a private file with one `name=password` line per login. Keep that file outside the
repository; the scripts never print a password. The service allows five sign-ins a minute from one address, so
run these about a minute apart.

| Script | Command |
|---|---|
| `extend-flow.js` | `node extend-flow.js <base> out <logins> <planner> <viewer>` |
| `types-flow.js` | `node types-flow.js <base> out <type> <other-campaign> <logins> <viewer> <administrator>` |
| `areas-check.js` | `node areas-check.js <base> <logins> <viewer>` |
| `recs-demo.js` | `node recs-demo.js <base> <logins> <planner> <viewer> check` |
| `unsynced-demo.js` | `node unsynced-demo.js <base> <logins> <planner> check` |
| `console-decide.js`, `console-nav.js`, `viewer-console.js` | `CONSOLE_URL=<console address> node console-nav.js <logins> <user> out` |

The scripts that decide, confirm or extend change the stored day. Reset it afterwards with
`POST <base>/api/days/<day>/reset` (the service must run with `DEMO_RESET=1`).
