# Who can do what

Six roles from the contract. **A proposal. What is enforced is in `platform/access/policy.yaml`.** The `X-Demo-Role` header is a simulation and stops nobody.

## The matrix

Yes means within the person's own area. "Own" means only things they made.

| | National | State | District | Supervisor | Partner | Analyst |
|---|---|---|---|---|---|---|
| **Area reach** | Whole campaign | Own state | Own district | Own facilities and teams | Areas they fund or support | Assigned campaigns, whole area |
| **View** | Yes | Yes | Yes | Yes | Published partner reports, and own | Yes |
| **Build** | Yes | Yes | Yes | Yes, from ready questions | Yes, partner-safe measures only | Yes |
| **Edit** | Own, and national standards | Own, and state standards | Own | Own | Own | Own; proposes changes to standards |
| **Save as a template** | Yes | Yes | Yes, for the district | For self | For self | Yes |
| **Publish to the library** | Yes, for all | Yes, for the state | No: asks state | No | No | No: prepares, a manager publishes |
| **Share** | Yes, also to partners | Yes, also to partners | Yes, internal only | In the app, within own district | No (can download) | Internal only |
| **Schedule** | Yes | Yes | Yes, internal only | To self | To self | Internal only |
| **Download** | Yes | Yes | Yes | Yes | Yes, partner version | Yes |
| **Data-quality columns** | Yes | Yes | Yes | Yes, for own teams | **No** | Yes |
| **Distributor (CDD) rows** | Totals; rows on request | Yes | Yes | Own teams | **No** | Yes |
| **Lowest place level** | Facility | Community | Community | Community | District (LGA) | Community |
| **Counts under 10** | Shown | Shown | Shown | Shown | Held back | Shown |
| **See the SQL** | Yes | Yes | Yes | Yes | Words and formula only | Yes |
| **See the audit trail** | All | Own state | Own reports | Own reports | Own reports | All, read only |

Personal data is not in the matrix because no role gets it. Everyone sees counts, and codes such as `CDD-0412`.

## Why

- **Publishing sits with national and state.** A standard report is quoted in meetings. The person who answers for the number should approve it.
- **The analyst builds but doesn't publish.** Two people see every standard: one who knows the logic, one who owns the meaning.
- **District can build freely.** Daniel's wait is the problem we are solving. Nothing in his own area needs approval.
- **District shares inside only.** Partners should not get two different figures from two offices.
- **Supervisors see quality columns for their teams.** They are the ones who can fix a missing household head tomorrow morning.
- **National starts at facility level.** One distributor's row is rarely a national question, and it is easily read as blame. It opens on request, and is logged.
- **Partners don't see quality columns or distributors.** Today's partner reports already drop quality columns. Small counts in a small place can point to a family, hence the district floor and the held-back small counts.
- **Partners do build.** The use case is for anyone in the campaign. They work from a safe subset, not a closed door.
- **Everyone sees the formula.** A number nobody can explain should not be shared.

## Rules for every service

1. **Two limits apply together:** what the role may see, and which area. A missing area means no access, not all areas.
2. **The server decides.** The screen explains the limit; it is never the only guard.
3. **Sharing never widens access.** A link opens with the reader's own limits. A file is built with the narrower of the sender's and the recipient's.
4. **A partner version is built fresh** from partner-safe columns. It is not the internal file with columns hidden.
5. **Hidden totals must not be guessable.** This is the goal, and it isn't reached yet. If one small count is hidden, hide a second or the total.
6. **Schedules re-check at sending time.** If the owner's access has ended, stop and tell the next person up.
7. **Log** builds, views of distributor rows, downloads, shares, schedules, publishes, approvals and refusals: who (role or code), what, area, when. Never the figures.
8. **Say what is hidden:** "Hidden for your role", not a silent gap.

## Partner-safe

A measure is partner-safe only if marked so. Default is no.

- Safe to start with: visits, successful visits, households registered, enrolled households not visited, items given, coverage against target (with its formula).
- Needs a decision: refusals, side effects, referrals, stock lost or damaged.
- Never: duplicates, missing fields, age errors, sync status, anything per distributor.

The catalogue has no field for this yet. Proposed: `"partnerSafe": true` on measures and fields.

