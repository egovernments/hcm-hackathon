# Working with HCM: the screen inside the HCM Console

Status, 23 December: **the screen is a page of the HCM Console** (`/console/employee/dss/next-best-action`), in the console's dashboard module. Our build of the console is deployed at `console-spare1.hack.digit.org/console/`.

**Checked on the deployed address, 23 December, in a browser with the team's supervisor login:** sign-in to the console works; the page opens at its address with the console's header and path; the screen inside it shows the campaign's real figures; this service opened its own session for the console's user without a second sign-in, with the role `HEALTH_FACILITY_SUPERVISOR`; Close the day and Day summary open; no script errors and no failed requests. A made-up token is refused.

**Home page link.** In our build the supervisor's console home shows a Dashboard card with "Supervisor Next Best Action" (checked in the same browser run). HCM's own console takes its home cards only from the shared access settings, where this entry is not applied (section 4); our build switches that off with one setting, `ROLE_BASED_HOMECARD=false`, and changes nothing in HCM.

## 1. What is connected today

| Direction | What | State |
|---|---|---|
| HCM → this service | Campaign data, read-only, counts only | Built ([read-layer.md](read-layer.md)) |
| HCM Console → this screen | A console page that shows the screen, with the console's header, side menu and path | Built (section 2) |
| Supervisor → this service | The console's own login is reused: no second sign-in | Built; checked with a real login on the sandbox |
| This service → HCM | Tomorrow's targets and team instructions written to HCM | Not built. It changes shared data and needs agreement first |

## 2. The console page

| Part | Where | What it does |
|---|---|---|
| Page | `DIGIT-Frontend/health/micro-ui-react19/web/packages/modules/health-dss/src/pages/employee/NextBestAction.js` | Console card and heading; shows the screen in a frame at `/six-pm-sharp/?embed=1` (or the address in the console setting `NEXT_BEST_ACTION_URL`) |
| Route and path | `.../health-dss/src/pages/employee/index.js` | `employee/dss/next-best-action` and its breadcrumb |
| Home card link | `.../health-dss/src/components/DSSCard.js` | "Supervisor Next Best Action" for supervisor roles |
| Console build | `DIGIT-Frontend/health/micro-ui-react19/Dockerfile`, `six-pm-sharp-console/` | Builds the `console` variant and serves on one address: the console (`/console/`), this service (`/six-pm-sharp/`), and the HCM APIs (everything else, passed to `HCM_URL`). The console's settings file is not copied: it is read from HCM (`CONSOLE_CONFIG_PATH`), with the home-card value set from `ROLE_BASED_HOMECARD` |

**Why a frame.** The screen was built and tested as one page before the console work started. With one day left, the console page hosts that page instead of a rewrite in console components. In embed mode (`?embed=1`) the page drops its own header and shows only the working screen.

**One login.** Console and screen are on the same address, so the screen can read the login the console already holds. It sends the token and the user id once to this service (`POST /api/session {"token": …, "user": …}`). The service asks HCM for that user with the token (`POST {HCM_URL}/user/_search`); HCM's gateway refuses a token that is not live. From then on the browser holds this service's own session cookie. The token is not stored and not logged, and of HCM's answer only the id, the name and the role codes are kept.

**Limit of this check.** HCM's gateway does not offer a "whose token is this" call, so the user id is the one the console states: it is checked to exist, not proven to own the token. A person with a live HCM login could state another user's id. The password sign-in of section 3 does not have this limit.

**Deploy.** On the hackathon server, from `DIGIT-Frontend/health/micro-ui-react19`: `hack-deploy console`. The main service must be deployed first (it is reached as `http://app:8080`).

## 3. Sign-in on its own address

Inside the console the token path of section 2 is used. Opened on its own address, the screen offers a sign-in box instead:

1. The supervisor enters their HCM user name and password in the screen's sign-in box.
2. The service passes them to HCM's own sign-in (`POST {HCM_URL}/user/oauth/token`, tenant from `HCM_LOGIN_TENANT`) and HCM answers yes or no.
3. On yes, the service keeps the user's HCM id, display name and role codes in memory for ten hours and gives the browser a session cookie that page scripts cannot read.
4. Each decision is stored with the HCM id of the user who made it.

**What is not kept:** the password, the user name typed, and the HCM token. Nothing from the exchange is written to the log. A failed sign-in shows a fixed message, never HCM's own reply. Five attempts a minute per address.

**Settings** (all optional; without `HCM_URL` there is no sign-in and the screen works as before):

| Setting | Meaning |
|---|---|
| `HCM_URL` | Where HCM is. The hackathon platform gives it to every deployed service |
| `HCM_LOGIN_TENANT` | The HCM tenant to sign in to. Default `kb` |
| `REQUIRE_LOGIN` | `1`: the day API answers only to a signed-in user. Unset: sign-in is offered, not required |
| `LOGIN_ROLES` | HCM role codes that may sign in, comma-separated. Unset: any HCM employee login |
| `HCM_CONSOLE_URL` | Where the screen's "HCM Console" link goes |

**Limits.** Sessions are held in memory, so a restart signs everyone out. The supervisor's area is not yet taken from their HCM account: every signed-in user sees the one demo ward.

## 4. Menu entry in the HCM Console (not applied)

The HCM Console builds its side menu from the access-control master data. An entry like the one below, given to the supervisor roles, would show "Next Best Action" in the side menu of every console and open the page (`navigationURL`: `/console/employee/dss/next-best-action`). It is **not applied**: the HCM sandbox is shared by all teams, so adding it is for the organisers to agree. The exact fields were not checked against the sandbox's master data.

```json
{
  "id": 0,
  "name": "SUPERVISOR_NEXT_BEST_ACTION",
  "displayName": "Next Best Action",
  "url": "url",
  "navigationURL": "<address of this service>",
  "leftIcon": "dynamic:ActionIcon",
  "enabled": true,
  "orderNumber": 20,
  "parentModule": "",
  "serviceCode": "",
  "path": ""
}
```

`id` must be a free number in the sandbox's list, and the entry needs a role-action row for each supervisor role.
