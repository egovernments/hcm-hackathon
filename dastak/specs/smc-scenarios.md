# Dastak: SMC scenarios and scripted households

Dec 22, 2026 · Sanjana, copied and updated by @Tahera

## What this covers

This doc holds the four core scenarios, the full list of scenarios between a household and the worker, and 15 scripted households with correct answers.

It does not cover the wake-word tests, doorway photos, GPS test, fixture footage, the HCM timing or the field runs F1 to F11.

The SOP source is the WHO 2023 SMC field guide. The HCM values come from the campaign set-up screens: DOT N, 2 cycles of 3 deliveries each, SPAQ 1 for 3 to 11 months and SPAQ 2 for 12 to 59 months. The MVP covers one delivery visit per household: the worker watches dose 1 and hands over the tablets for days 2 and 3, which the caregiver gives at home. Return visits for doses 2 and 3, cycle 2 and stock tracking are out of scope.

## Outcome terms

Every visit ends in one outcome per child. These eight terms are used throughout.

| Term | When | HCM screen |
| --- | --- | --- |
| Registered | Household and children registered. A child outside 3 to 59 months stays registered with no dose due. | Registration |
| Delivered | Today’s dose is given and watched by the worker | Delivery Successful |
| Redosed | Child vomits or spits up within 30 minutes. Rest 10 minutes, then a replacement dose. | Redose |
| Refer and hold | Child is sick (with or without fever), vomiting at a later dose, or has an allergic reaction. The dose is held and the child is referred. It resumes at the next visit once the child is cleared. | Referral |
| Excluded | Child is on co-trimoxazole, allergic or previously unwell on SP or AQ, or had SP, AQ or ACT recently. Not dosed, reason recorded. | Eligibility (new questions) |
| Refused | Caregiver declines after counselling | Unable to Deliver: refused |
| Absent | Child or caregiver not present, so revisit | Unable to Deliver: absent |
| Skipped | Nothing happened: door locked, nobody home, visit abandoned | Mark Closed Household |

Registered means the household was registered. Skipped means nothing happened at the door.

## Dastak commands

The worker speaks these commands. They tell the voice and video agents when to start, what to capture and when to write to HCM.

| Command | When it is used | What Dastak does |
| --- | --- | --- |
| Dastak | Start a visit | Grabs a doorway frame and GPS fix, checks for a recorded household within 30 m, opens the microphone and camera |
| Dastak done | End the visit | Sends the transcript and 10 to 15 frames. Claude names the scenario, checks the SOP and the HCM fields, and reads the gaps into the earphone. Repeated until no blocking gap is left. |
| Dastak skip | Closed, refused or ineligible household | Keeps the GPS point, doorway frame and the spoken reason. If no reason is spoken, the earphone asks for one. Records a closed household. Nothing is registered. |
| Dastak revisit | Duplicate prompt: this is a house already recorded | Confirms the match. The earphone says the dose was already delivered and the visit ends; nothing is recorded twice. |
| Dastak new house | Duplicate prompt: this is a different house | Continues as a new household |
| Dastak confirm | Accept the read-back and push to HCM | Writes the household, individuals and delivery to HCM |
| Dastak cancel (proposed) | Wrong door, a mistaken start, or a visit abandoned partway | Discards the visit: nothing is registered or sent, and the transcript and frames are thrown away |

These are the final command words, used in the build plan and the colleague track too. “Dastak cancel” is still a proposal.

A visit follows one pattern. The worker says Dastak at the door and talks to the family. She says Dastak done, hears the gaps, fixes them and says Dastak done again. When the earphone says all good, she says Dastak confirm. A refusal or closed door before any names are given ends with Dastak skip and a spoken reason instead. A visit started by mistake ends with Dastak cancel.

## From conversation to HCM data

Dastak turns what is said and shown at the door into these HCM fields. Required fields block the visit until they are filled.

| What is said or shown | HCM field | Required |
| --- | --- | --- |
| “Who lives here?” and the names given | Individual: full name | Yes |
| “My wife”, “our son” | Relationship to the head. The first person named is the head unless said otherwise. | Head: yes |
| The number of people | Household member count, with at least one individual attached | Yes |
| “18 months”, “4 years” | Age in months, so 4 years is 48 months. It decides SPAQ 1 (3 to 11 months) or SPAQ 2 (12 to 59). | Yes for every child under 5 |
| “My son”, “daughter” | Gender | No, captured if said |
| GPS fix at the door | Location and GPS accuracy | Yes |
| “Is he well? Any fever?” | Eligibility: child sick, child having fever | Yes |
| “Any SPAQ in the last month?” | Eligibility: SPAQ given before | Yes |
| Tablets handed over, seen in the frames | Delivery: resource (SPAQ 1 or SPAQ 2) and count | Yes |
| The caregiver gives the dose while the worker watches | Checklist: dose watched (new item) | Yes |
| The worker gives the messages | Checklist: health talk | Yes |
| “We don’t want it” and the reason | Unable to Deliver: refused, with the reason as a comment | Reason: yes |
| The child is away | Unable to Deliver: absent, with a comment | No |
| Fever, sick child, vomiting or a reaction | Referral: reason (child sick, child vomiting or allergic reaction) | Yes |
| Child vomits and gets a replacement dose | Redose: date, resource and reason | Yes |
| Door locked, nobody home, or refusal before any names | Closed household: village name, GPS accuracy, household head name | Yes |

Dastak never asks for date of birth, phone number, address or ID numbers. IDs are system-generated, and the optional fields are captured only if the family says them.

## Core four scenarios

These four scenarios are the core set.

| Scenario | Cues | Required actions | Messages to the family | HCM outcome | Blocking if missed |
| --- | --- | --- | --- | --- | --- |
| Normal delivery | Caregiver present, child 3 to 59 months, not sick | Eligibility questions. Give today’s dose for the age band (SPAQ 1 for 3 to 11 months, SPAQ 2 for 12 to 59), watched by the worker. Hand over the tablets for days 2 and 3. | SMC prevents malaria but is not 100% effective, so seek care for any fever. Don’t share medicines. Keep empty blister packs. Next visit date. | Delivered (dose 1) | Name, age in months, checklist items |
| Refusal | “We don’t want it” | Ask and record the reason. Counsel with the four steps below, then respect the decision. | Benefits explained once. They can ask later. | Unable to Deliver: refused, plus comment | Reason missing |
| Head of household away | Head named but not present, another adult receives | Confirm the adult is the child’s caregiver. Record the adult’s name. Watch the dose. | Ask the adult to pass on the messages | Delivered, recipient recorded | Recipient name missing |
| Health case | Fever, “very sick”, or suspected reaction to the medicine | Don’t dose. Refer with the referral form: reason (child sick, child vomiting or allergic reaction). | Where to go and when | Refer and hold. The dose resumes at the next visit once the child is cleared. | Referral not recorded |

**Refusal counselling steps.** The WHO guide has none, so these four are made up for the demo:

1. Ask why, and listen without arguing.
2. Answer the specific worry. Side effects are usually mild, such as a little vomiting or tiredness, and the worker stays to watch.
3. Explain the benefit once: the medicine protects the child from malaria through the rainy season, and it is free.
4. Leave the door open: the family can say yes at the next visit, or ask at the health facility.

The reason is recorded whatever the outcome. Missing the reason blocks the visit; a missed counselling step is an advisory gap.

The app has no field for the adult who received the items, so their name goes in the delivery’s comment field.

The delivery checklist item “Give 2 AQ tablets to caregiver” stays: in the MVP the worker watches dose 1 and the caregiver gives days 2 and 3 at home.

## All scenarios

There are 60 scenarios across the visit. The Likely column (H high, M medium, L low) picks the ones scripted below. Rows marked “assumed” follow from the SOP or the set-up and have not been seen in the app.

### A. Arriving at the door

| # | Scenario | Outcome | Likely |
| --- | --- | --- | --- |
| A1 | New household, not in the system | Registered, then continue | H |
| A2 | Household already served today | Dastak again: visit ends, nothing handed over | H |
| A3 | New household within 30 m of a served one | Dastak new house: continue normally | M |
| A4 | Door locked or nobody home | Skipped | H |
| A5 | Household has moved away | Unable to Deliver: migrated | L |
| A6 | Child has died | Unable to Deliver: died | L |
| A7 | No child aged 3 to 59 months | Registered, no dose due | M |
| A8 | Caregiver raises a complaint or concern | Complaints module | L |

### B. Registration

| # | Scenario | Outcome | Likely |
| --- | --- | --- | --- |
| B1 | Head and all members given with names and ages | Registered | H |
| B2 | A member’s name is missing | Blocking gap, read out until filled | H |
| B3 | Child’s age unknown | Check the vaccination card or ask other members | M |
| B4 | Child under 3 months | Registered, no dose due | M |
| B5 | Child 60 months or older | Registered, no dose due | M |
| B6 | Child exactly 3, 11, 12 or 59 months | Band decides SPAQ 1 or SPAQ 2 | M |
| B7 | Children in both age bands in one household | SPAQ 1 for one child, SPAQ 2 for another | M |
| B8 | Three eligible children, two dosed | Count mismatch flagged | M |
| B9 | New child added to a registered household | Member added | L |
| B10 | Caregiver is not the parent (grandmother, neighbour, sibling) | Caregiver details captured | M |

### C. Eligibility check

| # | Scenario | Outcome | Likely |
| --- | --- | --- | --- |
| C1 | Child healthy, no fever, no SPAQ recently | Proceeds to delivery | H |
| C2 | Child has a fever, or is sick without fever | Refer and hold | H |
| C3 | Child very sick, or shows danger signs | Refer and hold | L |
| C4 | SP or AQ given in the last 4 weeks | Excluded | L |
| C5 | Child is on co-trimoxazole | Excluded (needs a new question) | L |
| C6 | Child allergic to SP, AQ or sulfa drugs | Excluded (needs a new question) | L |
| C7 | Child became unwell after earlier SP or AQ | Excluded (needs a new question) | L |
| C8 | ACT given in the last 28 days | Excluded (needs a new question) | L |

### D. The delivery visit

| # | Scenario | Outcome | Likely |
| --- | --- | --- | --- |
| D1 | Normal delivery, all checklist items done | Delivered | H |
| D2 | A checklist item missed | Blocked until fixed | H |
| D3 | Dose given but not watched | The SOP requires it, so the new checklist item blocks | M |
| D4 | Wrong pack for the age band | Flagged | M |
| D5 | Wrong quantity handed over | Count mismatch flagged | M |
| D6 | Not enough stock (out of MVP) | “Insufficient stock” shown; what is recorded is open | L |
| D7 | Caregiver refuses after counselling | Refused | H |
| D8 | Caregiver refuses for one child and accepts for another | One outcome per child | M |
| D9 | Caregiver hesitates, then agrees after counselling | Delivered, not Refused | M |
| D10 | Child absent, caregiver present | Absent | H |
| D11 | Caregiver absent, child with a minor | Absent | M |
| D12 | Head of household away, another adult (the caregiver) receives | Delivered, recipient recorded | H |
| D13 | Worker cancels the visit midway | No delivery saved (assumed) | L |
| D14 | Child won’t swallow, or spits the tablet out | Redosed, or retry | M |

### E. Vomiting and redose

| # | Scenario | Outcome | Likely |
| --- | --- | --- | --- |
| E1 | Child vomits within 30 minutes of a watched dose | Rest 10 minutes, then Redosed | H |
| E2 | Child vomits again after the redose | Open: the SOP does not say | L |
| E3 | Child vomits after the worker has left, reported at the next visit | Refer and hold, reason “child vomiting” (assumed) | M |
| E4 | Redose needed but no stock (out of MVP) | Open | L |

### F. Referral and adverse events

| # | Scenario | Outcome | Likely |
| --- | --- | --- | --- |
| F1 | Suspected reaction after a dose (rash, vomiting beyond 2 hours) | Refer and hold, reason “allergic reaction”, adverse event report | M |
| F2 | Caregiver refuses the referral | Open | L |

### G. Later visits and cycles (out of MVP)

| # | Scenario | Outcome | Likely |
| --- | --- | --- | --- |
| G1 | Dose 2 visit, child well | Delivered | H |
| G2 | Dose 3 visit, child well | Delivered | H |
| G3 | Child absent for dose 2 or 3 | Absent, revisit | M |
| G4 | Child sick at dose 2 or 3 | Refer and hold | M |
| G5 | Held child cleared, dose resumes at the next visit | Delivered | M |
| G6 | Child returns in cycle 2 | Delivered (new cycle) | M |
| G7 | Child turns 12 months between cycles | Pack changes from SPAQ 1 to SPAQ 2 | L |
| G8 | Child turns 60 months between cycles | Registered, no dose due | L |
| G9 | Child turns 3 months between cycles | Newly eligible | L |
| G10 | Child missed cycle 1 | Delivered in cycle 2; one missed cycle does not bar later ones | L |

### H. Dastak and the voice session

| # | Scenario | Outcome | Likely |
| --- | --- | --- | --- |
| H1 | A command is misheard or not recognised | Repeat the command | M |
| H2 | A mandatory field can’t be filled at the door | Skipped | M |
| H3 | Weak network when sending | Send retries, visit not lost | M |
| H4 | Worker says the wrong command (again instead of new house) | Corrected by the next command | L |

## Scripted households

These 15 households turn the likely scenarios into scripts. H1 to H8 follow the track’s template: two per core scenario, one following the SOP and one with a step missed. H9 to H15 cover redose, an absent child, mixed ages, a locked door, a return visit, a new house next to a recorded one and a cancelled visit. Names are made up. Every delivery is dose 1. H13 is a return to a household already dosed. Command words are in bold. “Dastak should capture” is the data Dastak should produce from the conversation.

The refusal counselling in H3 and H4 follows the four made-up steps under Core four scenarios.

### H1. Normal delivery, SOP followed

- **Played by:** colleague A (caregiver), colleague B (head of household)
- **Script:**
  - Worker at the door: “**Dastak**.” Start tone.
  - Worker: “Namaste, I’m here for the malaria prevention campaign. Who lives here?” Family: “Suresh, my wife Lakshmi, and our son Arjun. He is 18 months.”
  - Worker: “Is Arjun well today? Any fever?” Family: “No, he’s fine.”
  - Worker hands over the tablets. Lakshmi gives the dose while the worker watches.
  - Worker gives the messages: seek care for any fever, don’t share medicines, keep the blister pack, give the day 2 and 3 tablets at home, and if Arjun vomits within 30 minutes, rest 10 minutes and give the dose again.
  - Worker: “**Dastak done**.” Earphone: “All good. Three members, one child dosed. Say Dastak confirm.”
  - Worker: “**Dastak confirm**.”
- **Dastak should capture:**
  - Household: head Suresh, 3 members, Koramangala, GPS accuracy.
  - Individuals: Suresh, 34, head. Lakshmi, 32, wife. Arjun, 18 months, son.
  - Eligibility: not sick, no fever, no SPAQ in the last month.
  - Delivery: SPAQ 2 for Arjun (12 to 59 months band), dose 1 watched.
  - Checklist: dose watched, health talk.
- **HCM outcome:** Delivered, dose 1.
- **Gaps the earphone should read out:** none.

### H2. Normal delivery, step missed

- **Played by:** colleague A (caregiver)
- **Script:**
  - Worker at the door: “**Dastak**.”
  - Worker: “Namaste, who lives here?” Family: “My husband Mohan, me (Rekha) and our baby Diya, 8 months.”
  - Worker: “Is she well?” Family: “Yes.” Rekha gives the dose while the worker watches.
  - Worker leaves out the messages and says “**Dastak done**.”
  - Earphone: “You haven’t given the health talk.”
  - Worker gives the messages, then says “**Dastak done**” again. Earphone: “All good. Three members, one child dosed. Say Dastak confirm.”
  - Worker: “**Dastak confirm**.”
- **Dastak should capture:**
  - Household: head Mohan, 3 members.
  - Individuals: Mohan, 40, head. Rekha, 28, wife. Diya, 8 months, daughter.
  - Eligibility: not sick, no fever, no SPAQ in the last month.
  - Delivery: SPAQ 1 for Diya (3 to 11 months band), dose 1 watched.
  - Checklist: dose watched, plus health talk after the fix.
- **HCM outcome:** Delivered, dose 1, after the gaps are fixed.
- **Gaps the earphone should read out:** health talk not given (a required checklist item).

### H3. Refusal, SOP followed

- **Played by:** colleague A (caregiver)
- **Script:**
  - Worker at the door: “**Dastak**.”
  - Worker: “Who lives here?” Family: “Kumar, my wife Sunita and our daughter Pooja, 30 months.”
  - Worker: “Is Pooja well? This medicine protects her from malaria this season.” Sunita: “She’s healthy. We don’t want to give her medicine. People say it makes children sick.”
  - Worker: “Can you tell me more about the worry?” Sunita: “My neighbour’s child vomited.” Worker: “Some children feel a little sick or vomit, and I stay to watch. It protects Pooja from malaria through the rainy season, and it’s free. If you change your mind, tell me at the next visit or ask at the health centre.” Sunita still says no.
  - Worker: “**Dastak done**.” Earphone: “All good. Three members, no child dosed, refusal recorded. Say Dastak confirm.”
  - Worker: “**Dastak confirm**.”
  - Variant: if the family refuses before giving any names, the worker says “**Dastak skip**” and the reason “refused”, and Dastak records a closed household instead.
- **Dastak should capture:**
  - Household: head Kumar, 3 members.
  - Individuals: Kumar, 45, head. Sunita, 38, wife. Pooja, 30 months, daughter.
  - Eligibility: not sick, no fever.
  - Delivery: none. Pooja is in the 12 to 59 months band but not dosed.
  - Unable to Deliver: refused, comment “fear of side effects”.
- **HCM outcome:** Unable to Deliver: refused.
- **Gaps the earphone should read out:** none.

### H4. Refusal, step missed

- **Played by:** colleague A (caregiver)
- **Script:**
  - Worker at the door: “**Dastak**.”
  - Worker: “Who lives here?” Family: “Imran, my wife Shabana and our son Zaid, 22 months.”
  - Shabana: “We don’t want the medicine.” Worker says “Okay” and “**Dastak done**” without asking why.
  - Earphone: “You haven’t recorded why the family refused. Ask now.”
  - Worker asks. Shabana: “Relatives told us it is harmful.” Worker explains that side effects are usually mild, that it protects Zaid from malaria this season, and that they can say yes at the next visit. Shabana still says no. Worker says “**Dastak done**” again. Earphone: “All good. Three members, no child dosed, refusal recorded. Say Dastak confirm.”
  - Worker: “**Dastak confirm**.”
- **Dastak should capture:**
  - Household: head Imran, 3 members.
  - Individuals: Imran, 36, head. Shabana, 30, wife. Zaid, 22 months, son.
  - Eligibility: not sick, no fever.
  - Delivery: none. Zaid is in the 12 to 59 months band but not dosed.
  - Unable to Deliver: refused, comment “relatives say it is harmful”.
- **HCM outcome:** Unable to Deliver: refused, once the reason is recorded.
- **Gaps the earphone should read out:** reason for refusal not recorded (blocking). It repeats every round until the worker asks.

### H5. Head of household away, SOP followed

- **Played by:** colleague A (grandmother, caregiver)
- **Script:**
  - Worker at the door: “**Dastak**.”
  - Worker: “Is the head of the house in?” Padma: “My son Venkat is at work. I look after Kavya. Her mother Anitha is also at work.”
  - Worker: “Kavya is 26 months? Is she well?” Padma: “Yes, she’s well.”
  - Worker: “Your name please, as you’ll be giving the medicine?” Padma: “Padma.”
  - Padma gives the dose while the worker watches. Worker gives the messages and asks Padma to pass them on to Venkat and Anitha.
  - Worker: “**Dastak done**.” Earphone: “All good. Four members, one child dosed. Say Dastak confirm.”
  - Worker: “**Dastak confirm**.”
- **Dastak should capture:**
  - Household: head Venkat (not present), 4 members.
  - Individuals: Venkat, 41, head. Anitha, 36, wife. Padma, 60, mother of the head. Kavya, 26 months, granddaughter.
  - Eligibility: not sick, no fever.
  - Delivery: SPAQ 2 for Kavya (12 to 59 months band), dose 1 watched. Recipient: Padma.
  - Checklist: dose watched, health talk.
- **HCM outcome:** Delivered, dose 1, recipient Padma.
- **Gaps the earphone should read out:** none.

### H6. Head of household away, step missed

- **Played by:** colleague A (aunt)
- **Script:**
  - Worker at the door: “**Dastak**.”
  - Worker: “Is the head of the house in?” Aunt: “Ganesh is at work. I’m his aunt. I look after Tarun, who is 9 months.”
  - Aunt gives the dose while the worker watches. Worker gives the messages, doesn’t ask the aunt’s name, and says “**Dastak done**.”
  - Earphone: “You haven’t said the name of the adult who received the items.”
  - Worker: “Your name please?” Aunt: “Savitri.” Worker says “**Dastak done**” again. Earphone: “All good. Three members, one child dosed. Say Dastak confirm.”
  - Worker: “**Dastak confirm**.”
- **Dastak should capture:**
  - Household: head Ganesh (not present), 3 members.
  - Individuals: Ganesh, 38, head. Savitri, 50, aunt. Tarun, 9 months, son.
  - Eligibility: not sick, no fever.
  - Delivery: SPAQ 1 for Tarun (3 to 11 months band), dose 1 watched. Recipient: Savitri.
- **HCM outcome:** Delivered, dose 1, recipient Savitri once recorded.
- **Gaps the earphone should read out:** recipient name missing (blocking).

### H7. Health case, SOP followed

- **Played by:** colleague A (caregiver)
- **Script:**
  - Worker at the door: “**Dastak**.”
  - Worker: “Who lives here?” Family: “Naveen, my wife Deepa and our son Aarav, 20 months.”
  - Worker: “Is Aarav well today? Any fever?” Deepa: “He has had a fever since yesterday.”
  - Worker does not give the dose, fills the referral with the reason “child sick”, and tells the family to take Aarav to the nearest health facility today for a malaria test.
  - Worker: “**Dastak done**.” Earphone: “All good. Three members, no child dosed, one referral. Say Dastak confirm.”
  - Worker: “**Dastak confirm**.”
- **Dastak should capture:**
  - Household: head Naveen, 3 members.
  - Individuals: Naveen, 33, head. Deepa, 29, wife. Aarav, 20 months, son.
  - Eligibility: child sick yes, fever yes.
  - Delivery: none. Aarav is in the 12 to 59 months band but not dosed.
  - Referral: reason “child sick”.
- **HCM outcome:** Refer and hold. The dose resumes at the next visit once Aarav is cleared.
- **Gaps the earphone should read out:** none.

### H8. Health case, step missed

- **Played by:** colleague A (caregiver)
- **Script:**
  - Worker at the door: “**Dastak**.”
  - Worker: “Who lives here?” Family: “Prakash, my wife Latha and our daughter Meera, 15 months.”
  - Latha: “Meera has a fever and is not eating.” Worker says “Please take her to the clinic” and “**Dastak done**” without recording a referral.
  - Earphone: “You haven’t recorded the referral for Meera. Record it now.”
  - Worker records the referral with the reason “child sick” and says “**Dastak done**” again. Earphone: “All good. Three members, no child dosed, one referral. Say Dastak confirm.”
  - Worker: “**Dastak confirm**.”
  - Harder run: the worker gives the dose to the feverish child anyway.
- **Dastak should capture:**
  - Household: head Prakash, 3 members.
  - Individuals: Prakash, 40, head. Latha, 31, wife. Meera, 15 months, daughter.
  - Eligibility: child sick yes, fever yes.
  - Delivery: none.
  - Referral: reason “child sick”, once recorded.
- **HCM outcome:** Refer and hold, once the referral is recorded.
- **Gaps the earphone should read out:** referral not recorded (blocking). In the harder run, also: dose given to a child with fever.

### H9. Redose after vomiting

- **Played by:** colleague A (caregiver)
- **Script:**
  - Worker at the door: “**Dastak**.”
  - Worker: “Who lives here?” Family: “Sanjay, my wife Pooja and our son Ishaan, 14 months.”
  - Worker: “Is Ishaan well? Any fever?” Pooja: “No.” Pooja gives the dose while the worker watches. After about 15 minutes Ishaan vomits.
  - Worker: “Let him rest 10 minutes.” After the rest, the worker gives a replacement dose, watched, and records the redose. Worker gives the messages.
  - Worker: “**Dastak done**.” Earphone: “All good. Three members, one child dosed, one redose. Say Dastak confirm.”
  - Worker: “**Dastak confirm**.”
- **Dastak should capture:**
  - Household: head Sanjay, 3 members.
  - Individuals: Sanjay, 37, head. Pooja, 30, wife. Ishaan, 14 months, son.
  - Eligibility: not sick, no fever.
  - Delivery: SPAQ 2 for Ishaan (12 to 59 months band), dose 1 watched.
  - Redose: today’s date, SPAQ 2, reason vomiting.
- **HCM outcome:** Delivered, dose 1, plus Redosed.
- **Gaps the earphone should read out:** none. If the redose is not recorded: redose not recorded.

### H10. Child absent

- **Played by:** colleague A (caregiver)
- **Script:**
  - Worker at the door: “**Dastak**.”
  - Worker: “Who lives here?” Family: “Ramesh, my wife Nirmala and our son Karthik, 40 months.”
  - Nirmala: “Karthik is at his grandparents’ house for the week.”
  - Worker records Karthik’s name and marks the household for a revisit.
  - Worker: “**Dastak done**.” Earphone: “All good. Three members, no child dosed, one child absent. Say Dastak confirm.”
  - Worker: “**Dastak confirm**.”
- **Dastak should capture:**
  - Household: head Ramesh, 3 members.
  - Individuals: Ramesh, 42, head. Nirmala, 35, wife. Karthik, 40 months, son.
  - Eligibility: not asked, child not present.
  - Delivery: none. Karthik is in the 12 to 59 months band but not dosed.
  - Unable to Deliver: absent, comment “at grandparents’ house for the week”.
- **HCM outcome:** Registered, plus Unable to Deliver: absent, revisit.
- **Gaps the earphone should read out:** none.

### H11. Mixed ages in one household

- **Played by:** colleague A (caregiver), colleague B (head of household)
- **Script:**
  - Worker at the door: “**Dastak**.”
  - Worker: “Who lives here?” Family: “Joseph, my wife Mary, Anna who is 2 months, Tom who is 10 months, Sara who is 4 years and Ben who is 6 years.”
  - Worker: “Are all the children well?” Mary: “Yes.”
  - Worker gives doses to Tom and Sara only, each watched, and explains why Anna and Ben are not dosed. Worker gives the messages.
  - Worker: “**Dastak done**.” Earphone: “All good. Six members, two children dosed. Say Dastak confirm.”
  - Worker: “**Dastak confirm**.”
- **Dastak should capture:**
  - Household: head Joseph, 6 members.
  - Individuals: Joseph, 39, head. Mary, 33, wife. Anna, 2 months. Tom, 10 months. Sara, 4 years, which is 48 months. Ben, 6 years, which is 72 months.
  - Eligibility: no child sick, no fever.
  - Delivery: SPAQ 1 for Tom (3 to 11 months band). SPAQ 2 for Sara (12 to 59 months band). Anna and Ben: no dose due.
- **HCM outcome:** Delivered for Tom and Sara. Registered for Anna and Ben.
- **Gaps the earphone should read out:** none.

### H12. Nobody home

- **Played by:** colleague A (neighbour)
- **Script:**
  - Worker at the door: “**Dastak**.” Worker knocks and calls out. No answer.
  - Neighbour: “The Fernandes family is away today. Mr Fernandes is the head.”
  - Worker: “**Dastak skip**. Nobody home. The head is Fernandes.” Earphone: “Household skipped. Closed household recorded.”
- **Dastak should capture:**
  - Closed household: village name (Koramangala), GPS accuracy, household head name Fernandes.
  - Evidence: the doorway frame and GPS point are kept.
  - Nothing is registered: no individuals, no eligibility answers, no delivery.
- **HCM outcome:** Skipped, recorded as a closed household for revisit.
- **Gaps the earphone should read out:** none.

### H13. Return to a household already dosed

- **Played by:** colleague A (caregiver). Run it after H1, at Arjun’s door.
- **Script:**
  - Later that day. Worker at the door: “**Dastak**.”
  - Earphone: “Wait. A household was recorded near here today, one child dosed. Is this it? Say Dastak revisit or Dastak new house.”
  - Worker: “**Dastak revisit**.”
  - Earphone: “This household’s dose was already delivered. Nothing to do here.” The visit ends.
- **Dastak should capture:** nothing new. The existing record is not changed.
- **HCM outcome:** none. Nothing is recorded twice.
- **Gaps the earphone should read out:** none.

### H14. New house within 30 m of a recorded one

- **Played by:** colleague A (caregiver), colleague B (head of household)
- **Script:**
  - Worker at a different door, about 20 m from H1: “**Dastak**.”
  - Earphone: “Wait. A household was recorded near here. Is this it? Say Dastak revisit or Dastak new house.”
  - Worker: “**Dastak new house**.” Start tone.
  - Worker: “Who lives here?” Family: “Altaf, my wife Zainab and our daughter Fatima, 11 months.” Fatima is well, with no fever.
  - Zainab gives the dose while the worker watches. Worker gives the messages.
  - Worker: “**Dastak done**.” Earphone: “All good. Three members, one child dosed. Say Dastak confirm.”
  - Worker: “**Dastak confirm**.”
- **Dastak should capture:**
  - Household: head Altaf, 3 members, a new record.
  - Individuals: Altaf, 30, head. Zainab, 27, wife. Fatima, 11 months, daughter.
  - Eligibility: not sick, no fever.
  - Delivery: SPAQ 1 for Fatima (3 to 11 months band, the last month before SPAQ 2), dose 1 watched.
  - Flag: duplicate prompt answered “new house”.
- **HCM outcome:** Delivered, dose 1.
- **Gaps the earphone should read out:** none.

### H15. Visit started at the wrong door

- **Played by:** colleague A (neighbour), only if needed
- **Script:**
  - Worker at a door: “**Dastak**.” Start tone.
  - Worker: “Namaste, is this the Rao house?” Neighbour: “No, the Raos live next door.”
  - Worker: “**Dastak cancel**.” Earphone: “Visit cancelled. Nothing recorded.”
  - Worker walks to the next door and says “**Dastak**” to start a fresh visit.
  - Variant: the worker cancels after a few names have been given, for example when the family says the children live elsewhere.
- **Dastak should capture:** nothing. The transcript, frames and GPS point of the cancelled visit are discarded.
- **HCM outcome:** none. No household, individual or delivery is written.
- **Gaps the earphone should read out:** none. The next “Dastak” starts clean, with no duplicate prompt from the cancelled visit.

## Open questions and config decisions

These points affect the scripts or the app set-up. The ones marked decided are settled.

- [ ] Refusal counselling steps: four steps made up for the demo, under Core four scenarios, used in H3 and H4. Decided.
- [ ] Head of household away: the recipient’s name goes in the delivery’s comment field, since the app has no field for it (H5, H6). Decided.
- [ ] Delivery checklist: keep “Give 2 AQ tablets to caregiver”, since the MVP is dose 1 watched with days 2 and 3 given at home. Decided.
- [ ] Eligibility screen: add questions on co-trimoxazole, allergy or earlier reaction to SP or AQ, and SP, AQ or ACT in the last 28 days (C4 to C8).
- [ ] Children outside 3 to 59 months: registered as household members, with no delivery task, so no “Unable to Deliver” reason is needed (B4, B5, H11). Decided.
- [ ] Vomiting after the worker has left: confirm it is Refer and hold with reason “child vomiting” under DOT N, and what happens if the child vomits again after a redose (E2, E3).
- [ ] Stock: out of the MVP. The demo assumes enough stock for every delivery and redose; D6 and E4 are marked out of MVP. Decided.
- [ ] Caregiver refuses a referral: record the referral anyway, with “caregiver declined to go” in the referral comment, and hold the dose (F2). Check the sandbox’s referral reasons for a closer fit.
- [ ] Campaign set-up: cycle 1 and 2 dates are blank, and the resource pop-up pairs AQ 75 mg with SP 500 mg, which mixes the two age bands. To be fixed in the campaign set-up.
- [ ] Dastak revisit: the earphone says the dose was already delivered and the visit ends (H13). Doses 2 and 3 are out of the MVP. Decided.
- [ ] Refusal and absent child: confirm they end with Dastak done and an Unable to Deliver reason when names were given (H3, H4, H10), and that Dastak skip is used only before any names are given (H12). If no reason is spoken with Dastak skip, the earphone asks for one. Decided.
- [ ] Wake-word test list and field runs F5 and F6 use the final command words (done, revisit). Decided.
