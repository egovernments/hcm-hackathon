# Dastak

**Dastak** — *dastak* (दस्तक): a knock at the door.

A phone-first, hands-free web app for health campaign field workers. The
worker knocks, talks to the household as they normally would, and walks away.
Dastak turns that conversation into HCM household, individual and delivery
records, and tells them through an earphone what they still need to fix —
before they reach the next door.

> The organisers' repo has no SUBMISSION template at the root, so this file
> lives here. If a template lands at the root later, this moves there.

---

## Persona

**A campaign field worker, registering and serving households door to door.**

They walk a settlement with a bag of commodities. At each door they greet the
household, work out who lives there, hand over what the household is due,
demonstrate how to use it, and deliver the campaign's health messages. They do
this fifty or more times a day, often in heat, often holding things.

What makes their job hard is not the conversation. It is everything around it:

- **Their hands are full.** A phone that needs tapping is a phone that gets
  put down, and data that gets entered from memory an hour later.
- **The form comes after the conversation.** By the time they open the app,
  the household size, the names and the reason someone refused are already
  fading.
- **They cannot tell whether they followed the SOP.** Nobody can recall which
  of eleven required messages they actually said at the seventh door.
- **They do not know if they have been here before.** Two workers can serve
  the same house in one round, and neither finds out.

Dastak is built for the worker whose hands are full and whose memory is the
only thing holding the record together. The phone is chest-mounted. **Nothing
in a visit requires a tap.**

---

## The voice journey

Five steps. The worker's hands never leave their work.

### 1. "Dastak" — knock

The worker says **"dastak"** at the door. The phone grabs a still of the
doorway, takes a GPS fix, and checks whether a household has already been
served within 30 metres. The earphone answers in one line: it is clear to go
ahead, or a household was already recorded here. The worker then says
**"Dastak revisit"** or **"Dastak new house"** and gets on with it.

The check informs; it never blocks. The worker is standing at the door and
can see what the database cannot.

### 2. Talk — the visit itself

The worker has the conversation they would have had anyway. Speech
recognition runs throughout; the chest-mounted camera grabs stills as the
visit goes on. **This step has no interface.** The best thing Dastak can do
while someone is talking to a household is stay out of the way.

### 3. "Dastak done" — walk away

The worker says **"dastak done"** and starts walking. The transcript, the
frames and the GPS fix go to Claude, which works out which delivery scenario
this door was, checks the conversation against that scenario's SOP, and pulls
out the household, the people in it and what was handed over.

### 4. Listen — the readback

The earphone reads back what Dastak understood and what is missing, worst
first:

> *"Four people, head Asha Rao, two nets to Asha. You didn't say how to wash
> the net. And I didn't catch the child's age — how old is the youngest?"*

The worker answers out loud while walking. Gaps are what the worker must fix:
a mandatory field nobody said, an SOP message that was skipped, a delivery
that does not add up, or evidence the camera never caught. **System-generated
fields are never asked** — Dastak will not read out an individual ID.

### 5. "Dastak confirm" — file it

The worker says **"Dastak confirm"**. "Okay" is ordinary speech and files
nothing. Dastak writes the household, the individuals, the
household members, the project beneficiary and the delivery task to HCM. If
the door could not be completed at all — nobody in, turned away at the
threshold, plainly not eligible — the shortcut is **"dastak skip"**, which
files the door with its reason and moves on.

---

## What you need to try it

**A phone with a microphone.** This is not optional and not a detail:

- Speech recognition uses the Web Speech API, which in practice means
  **Chrome**. Safari and Firefox will not run the voice flow.
- The microphone and camera need a **secure context** — HTTPS, or
  `localhost`.
- A **chest mount and a wired earphone** are what the flow was designed
  around. It works holding the phone, but that is not the thing being
  demonstrated.
- Desktop will load the page and show service health. It will not show you
  the product.

---

## TODO before judging

- [ ] **Test login** — field worker credentials for tenant `kb`, so a judge
      can sign in and walk a door. Not yet issued.
- [ ] **Deployed address** — the `hack-deploy` URL. Not yet deployed.
- [ ] **Real SOP** — the four scenarios in `config/tenants/kb.json`
      (`normal_delivery`, `refusal`, `head_of_household_away`,
      `health_referral`) are **drafts** we wrote from the generic HCM delivery
      flow. They each carry `"draft": true`. The campaign's actual SOP replaces
      them.
- [ ] **Real project and product variant ids** — placeholders in the tenant
      config today, resolved from HCM at runtime.

---

## Where things are

| Path | What it is |
|---|---|
| `specs/SUMMARY.md` | The HCM mapping, with a file path and line behind every claim |
| `contracts/index.ts` | Shared types — phone, server and Claude all agree here |
| `config/tenants/kb.json` | Everything tenant-specific, including the draft SOPs |
| `server/` | The deployable service: `hcm`, `db`, `brain`, `duplicate` |
| `web/` | The phone app: `voice`, `camera`, `visit` |

Each folder has a `NOTES.md` with how to run it, how to test it, its status
and what is known to be wrong with it.

## Status

**Scaffold and contracts.** The service deploys, serves the web app and
reports dependency health. The HCM mapping is researched and written down.
The capture, the Claude call and the HCM writes are specified but **not
built**.

---

## Related use cases

Dastak was not built to a single use case, but it leans on two from
`hackathon/usecases.yml`:

- **04B — Focused Deduplication: catch it live.** The duplicate check runs at
  the door, before anything is saved, and reads the answer into the worker's
  ear.
- **09 — Programme SOP to automated checks.** Every visit is scored against
  the campaign's SOP, which is config rather than code.
