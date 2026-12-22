# "Dastak revisit" fix (23 Dec 2026)

Branch `s5-visit`, committed locally and not pushed. Not yet tried on a phone.

## This changes the written behaviour

`specs/smc-scenarios.md` (H13 and the command table) says revisit ends the visit
with "This household's dose was already delivered". The code did that. Revisit
now opens a visit on the recorded household, as requested. The spec still has
the old text.

## The three checks

| Check | Result | Fix |
| --- | --- | --- |
| Is "Dastak revisit" heard? | It was in the glossary key terms, and "revisit" and "re visit" matched. "Revisits" and "revisited" were read as a bare "Dastak". | Those variants now match. |
| Does the state machine open a visit? | No: revisit closed it by design. A bare "Dastak" at the prompt said "Visit still open". | Revisit goes straight to listening, like new house. A bare "Dastak" repeats the question. |
| Does confirm update the household? | It had no way to: the server would have registered a second household. | The visit carries the matched `householdId`; the server adds to that household. |

On confirm for a revisit:

- No new household and no second head.
- People already recorded are matched by name; only new people are created.
- A child with a delivery already recorded gets no new task.
- Other children get a new task for today's outcome. Earlier tasks stay as
  history; no existing row is edited.
- If the household cannot be read, nothing is written and the phone retries.
- "Dastak skip" is refused after revisit, because it files a new household.

## Tests

| Suite | Result |
| --- | --- |
| `web/visit`: full path (Dastak, possible match, revisit, done, confirm), and confirm through the real route on the fixture HCM client | 37/37 |
| `web/voice` | 29/29 |
| `web/camera` | 21/21 |
| Brain tests, root type check | 17/17, clean |

`test:hcm` was not run, because it writes to the shared sandbox.

## Not verified

- **The HCM lookup has not run against real HCM.** This worktree has no HCM
  login. Request shapes were checked against the service source only. Do one
  revisit on the sandbox before relying on it.
- **Why the live test failed** is not confirmed. Another possible cause: the mic
  is muted while the earphone speaks, so an answer given over the prompt is
  lost. Answer after it finishes.

## Risks to decide on

1. **Second dose.** Revisit no longer says anything about an earlier dose, and
   the worker is not told when confirm leaves a delivery out. Suggested: a fixed
   line on revisit, "Check who already had a dose before giving any."
2. **Households filed by another app** may have no `beneficiaryId`. Their
   earlier delivery would not be found, and a second one could be recorded.
3. **Name matching.** A name heard differently creates a second person, and that
   child's earlier dose is not seen.
4. **Member count** in HCM is not raised when a revisit adds someone.
5. The confirm route has no login, so anyone who knows a household id can add to
   it.

## Merging with `s4-brain`

A trial merge has no conflicts. In the merged copy, brain 40/40, visit 37/37,
camera 21/21 and voice 28/28 pass (the live token test was skipped: no key).

One case to fix after merging: on a revisit, if a child with a delivery already
recorded is reported as dosed again while sick, the early "already recorded"
return also leaves out the new referral.

Final responsibility for the campaign rules and the records stays with the team.
