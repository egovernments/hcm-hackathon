# Working with HCM: sign-in and the link from the HCM Console

Status: **sign-in built and tested against a stand-in for HCM, 23 December.** It has not yet been tried with a real HCM login on the sandbox. The menu entry in section 3 is **not applied**.

## 1. What is connected today

| Direction | What | State |
|---|---|---|
| HCM → this service | Campaign data, read-only, counts only | Built ([read-layer.md](read-layer.md)) |
| Supervisor → this service | Sign-in with the supervisor's HCM account | Built; not yet tried on the sandbox HCM |
| This screen → HCM | "HCM Console" in the screen's path is a link back | Built |
| HCM Console → this screen | A menu entry that opens this screen | Written below, not applied |
| This service → HCM | Tomorrow's targets and team instructions written to HCM | Not built. It changes shared data and needs agreement first |

## 2. Sign-in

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

## 3. Menu entry in the HCM Console (not applied)

The HCM Console builds its side menu from the access-control master data. An entry like the one below, given to the supervisor roles, would show "Next Best Action" in the menu and open this screen. It is **not applied**: the HCM sandbox is shared by all teams, so adding it is for the organisers to agree. The exact fields were not checked against the sandbox's master data.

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
