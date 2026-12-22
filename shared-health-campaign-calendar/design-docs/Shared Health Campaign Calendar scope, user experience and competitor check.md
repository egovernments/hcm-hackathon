# Shared Health Campaign Calendar: scope, user experience and competitor check

*Dec 22, 2026 · Niharika*

---

## What it is and why

The Shared Health Campaign Calendar is one neutral calendar where every organisation's health campaigns appear by district, so clashes and chances to combine are found before campaigns start.

Campaign plans sit in separate tools, spreadsheets and emails, so no one sees the whole picture. More than 450 campaigns have been planned each year since 2020. When they pile up, routine care suffers: in Cameroon's Far North, nine campaigns in one year coincided with outpatient visits down 18% and antenatal care down about 70% in the busiest periods. When they are combined, results can be strong: Tanzania combined measles-rubella, mass drug administration and vitamin A, reaching 97% and 93% coverage across a target above 21 million people. That combination happened by coincidence, and the Central African Republic built its four-campaign timetable by hand.

The bet being tested: partners will keep campaigns in a shared calendar only if it is useful on day one. HCM campaigns give the calendar something to show from the first visit.

The product is a companion to HCM, outside DIGIT, open source and not a standalone SaaS. HCM sits inside the flow at three points: it feeds campaigns in, it is where a clashing campaign is moved, and it shows what else is running when someone creates a campaign.

Source: the Shared Health Campaign Calendar brief.

## Scope

The hackathon build covers the ten baseline deliverables in the brief, plus HCM inside the flow.

### What gets built

#### 1. Set up first (country administrator)

- **Country and area list:** choose the country, see the area lists available for it (HCM's tree, DHIS2, free public sources) and pick one. It becomes the country's single area list. Each country uses its own names for the levels (LGA in Nigeria, district in India), and the administrator picks which level the check runs on.
- **Connect sources:** HCM, plus one outside source (the WHO AFRO polio calendar), pulled in read-only and labelled. Their campaigns arrive pre-filled. Any area name that does not match the list is confirmed once by the administrator.
- Tie each district officer's email to an area, and set the check rules (check level, 14-day window, combinable pairs).

#### 2. Add and manage (signed-in organisation)

- The first question is where the campaign is run: HCM Console, another platform, or none.
- **On HCM:** the person is sent to HCM, signs in and allows access there, then comes back and picks the campaign from their HCM list. Name, type, areas and dates arrive pre-filled, and they confirm and add events.
- **On another platform:** a few questions (which platform, how to get the campaigns, which level it uses), then one fixed CSV template, the file import the brief asks for.
- **On none:** a short form with the name, type of campaign, areas picked from the country's list, and events with their dates.
- **One common record for every source:** name, category or intervention, areas covered at the check level, events with start and end dates, owning organisation, status and source system. An optional link points to the full plan, microplan or checklists, which stay in the source tool.
- **Entry checks:** areas come only from the list, dates must be valid, a duplicate warning appears for a campaign that looks like an existing one, and every record shows its source (HCM, outside source or self-reported).
- Optional events inside a campaign (planning, training, delivery, supervision, review). By default a campaign is one event.
- Draft and published status. A draft is visible only to its owner and can run a preview check.
- An organisation edits only its own campaigns, and everyone can view.
- **Act on a clash or chance to combine:** edit dates in the calendar, propose and accept a combine, or open the campaign in HCM from the clash card. For an HCM campaign the change is made in HCM.
- Tag a campaign (for example by disease or donor) and filter by tag.
- **A stale-data nudge:** an email to the owner when a campaign that is running or about to start has not been updated for a set number of days.

#### 3. Just view (no login)

- Pick a country when you arrive, then answer one question: where in that country are you? It is a search box (type a place name, or use my current location) and it can be skipped. The first screen is Upcoming campaigns in that country, sorted by start date, with Happening now on top, and a Near you row if a place was given. The country list needs only the country, so it works before any area list exists.
- **Set my place:** search for a place, or tap use my current location if the browser allows it. The place is resolved to an area and shown for confirmation. Only the chosen area is kept, never the exact location.
- Filter chips on that list for date range, category, tag and area. Each campaign is a card (name, type, dates, areas, owner, source label), and its page shows the status, events and the reason for any clash or chance to combine.
- **Near you:** once a place is set, a Near you row appears above the country list with that area's campaigns, followed by a Nearby group of other areas under the same parent. Without a place the country list still shows everything.
- **A shared report** for donors and the coordination body: a printable or downloadable summary of a country or area showing who is running what, when, and the clashes and chances to combine.

#### 4. View and have it in my calendar (an email address, no login)

- **Follow a campaign.** Its events appear in the follower's calendar, delivery days only by default, and can be switched off.
- An activity feed of what changed, shown as cards.
- **Area alerts for anyone:** pick a place and a width (just my area, areas in my region, or the whole country), add an email address and verify it once. If a person gives no place, the alert covers the whole country, and the signup says so ("You will get an email for every new campaign in Tanzania. Pick a place to get fewer."). Each email carries a calendar file and an unsubscribe link. The administrator can pre-subscribe district officers, who use the same mechanism. Alerts also show in the product through the area page, the feed and a bell.
- A calendar subscription for an area view, and a downloadable calendar file for any campaign.

#### Behind every intent

- The per-area check that finds clashes and chances to combine, explains why, and lets owners decide.
- **HCM in the flow:** a redirect to HCM for sign-in and permission, a link back into HCM to fix a clashing HCM campaign, and a preview of what else is running when a campaign is created in HCM.
- **Telemetry** as plain logged events with no outside service: a campaign added or changed (with its source), a clash flagged, a clash acted on, a calendar file downloaded, a subscription created, an alert sent.
- A public repo, a README, a realistic seed dataset and an open licence.

## Users and what each one wants

Four intents describe what people come to do, and several kinds of people share each one. Setup comes first because nothing else works until a country has an area list and sources. Only the first two intents need an account.

| Intent | What they get | Who has this intent | Login |
|---|---|---|---|
| Set up | Pick the area list, connect sources, confirm area names that need matching, tie officer emails to areas, set the check rules | Country administrator | Login |
| Add and manage | Add or confirm campaigns from HCM, another platform or a form, draft and preview check, edit own campaigns, act on clashes, tags | NGO and partner planners, programme managers who run campaigns | Login |
| Just view | All campaigns, filters, the area page, Set my place, shared reports | Donors and multilaterals, the coordination body in meetings, programme managers, anyone curious | None |
| View and have it in my calendar | The same, plus area alerts by email with a calendar file for a place and width they choose, a calendar subscription, follow and the feed | District health officers, programme managers, the coordination body | None. An email address is enough |

Hierarchies differ by country: Nigeria runs state, LGA and ward, Pakistan runs province, district, tehsil and Union Council. So the tool never hardcodes the word district. Each country has one area list with its own level names, picked once from the integrated lists, and the check runs at a level the administrator sets. Screens use the country's own word for it, and district is only the default label.

Build order follows the journey: setup first, then add and manage, then just view, then calendar and alerts.

## Getting started and adding a campaign

Nobody is asked about hierarchies or boundaries except the administrator, and only once per country.

1. Pick a country, then answer one more question: where in that country are you? The person types a place name into a search box over the country's area list, or taps use my current location, and can skip it. If the country has no area list yet, the administrator picks one from the integrated lists (HCM's tree, DHIS2, public sources), and viewers can still look at campaigns meanwhile.
2. A partner is asked one question: where do you run this campaign? HCM Console, another platform, or none.
3. **HCM:** go to HCM, sign in and allow access there, come back and pick the campaign from the list, confirm it and add events.
4. **Another platform:** a few questions (which platform, how to get the campaigns, which level it uses), then one fixed CSV template. Names that do not match the area list go to the administrator once.
5. **None:** a short form with name, type of campaign, areas picked from the list, and events with dates.
6. Save as a draft, see the preview check, then publish.

**What we do not ask for:** microplans, checklists and other detailed planning data. They stay in the tool where the campaign is run, and the record carries an optional link to them. Asking for everything would leave the calendar empty, which is the brief's own warning.

## Journey by intent

Each intent below says what the person can do, how, and what problem it solves. They all start from the same home: pick a country, then Happening now, Upcoming in your country, and Near you.

### 1. Set up (country administrator)

**Problem it solves.** Without an area list and sources, the calendar is empty and the check has nothing to run on.

1. Choose the country.
2. See the area lists available for it (HCM's tree, DHIS2, public sources) and pick one.
3. Connect HCM and one outside source. Their campaigns arrive pre-filled.
4. Confirm the few area names that did not match, once.
5. Set the check level, the 14-day window and the combinable pairs. Pre-subscribe district officers to alerts.

**Value.** One setup per country, and everyone else never sees a hierarchy. The calendar has campaigns on day one.

### 2. Add and manage (signed-in organisation)

**Problem it solves.** Campaigns live in separate tools, spreadsheets and emails, so no one can see or coordinate them.

1. Sign in with email and a one-time code.
2. Answer one question: where do you run this campaign? HCM, another platform, or none.
3. Confirm a pre-filled campaign, or add one with a short form: name, type, places (typed into a search box and kept as chips) and events with dates.
4. Save as a draft and see the preview check: does it clash with, or could it combine with, anything in those places?
5. Publish. If a clash or chance to combine appears later, act on it: change dates in the calendar, propose a combine, or go to HCM for an HCM campaign.

**Value.** Entry takes minutes, the owner sees problems before publishing, and a clash is found by the system instead of by luck. A stale-data nudge asks the owner to update a campaign that has gone quiet.

### 3. Just view (no login)

**Problem it solves.** Donors, ministries and coordinators chase updates by email to learn who is running what, where and when.

1. Pick a country, and optionally say where in it they are.
2. See Happening now, Upcoming, and Near you. Filter by dates, category, tag and place.
3. Open a campaign to see its places, events, owner, source and any clash or chance to combine.
4. Download a shared report for a country or place.

**Value.** One shared picture, with no account and no chasing. The report replaces assembling a status email by hand.

### 4. View and have it in my calendar (email address, no login)

**Problem it solves.** Officers and managers who never log in still need to hear in time that a campaign is coming, clashing or changing.

1. Pick a place and a width (just my area, areas in my region, or the whole country), add an email and verify it once.
2. Get an alert email with a calendar file when a campaign is published, changes, or is about to start, or when a clash appears in their area.
3. Subscribe to a calendar feed for the place, or follow a single campaign and see its events in their own calendar.
4. Open the feed or the bell to see what changed, with a short before and after.

**Value.** The calendar comes to them. A district officer finds out about a clash in their inbox or calendar, in time to act.

### Where the chatbot fits

The chatbot is a conversational assistant on every screen, for every intent. It answers from the calendar's own data and never from memory, so each answer names the campaigns it used. It can read for anyone, and it changes something only when a signed-in owner confirms.

- **Set up:** "Which area lists exist for Nigeria?" and "Which names still need matching?"
- **Add and manage:** "Can I run SMC on 5 to 9 March in Kinondoni?" gives the same answer as the preview check. "Add a vitamin A round in Ilala, 7 to 11 March" fills the form, and the owner reviews and publishes it.
- **Just view:** "What is running in Ilala in March?" and "Summarise this country's upcoming campaigns."
- **View and have it in my calendar:** "Any clashes in my area?" and "Alert me about campaigns in Kinondoni."

This is the brief's agent interface, a stretch item, so we build it only once the baseline works. The home with its filter chips stays as the fallback, and a chatbot is only as good as the data behind it.

## The flow

Every campaign is checked per district the moment it is added or changed, and HCM is where a clashing campaign gets fixed.

**One record per campaign, checked per area** (boxes marked *[HCM]* are where HCM is in the flow):

```mermaid
flowchart TD
    Setup["Set up once per country: area list, sources, rules, officers"]
    Setup --> HCM["[HCM] HCM campaigns<br/>arrive on their own"]
    Setup --> Ext["One external source<br/>read-only, shows its source"]
    Setup --> Form["Partner form or CSV<br/>areas picked from the list"]
    HCM --> Rec["One record: name, type, areas, events and dates, owner, status, source"]
    Ext --> Rec
    Form --> Rec
    Rec --> Check{"Per-area check"}
    Create["[HCM] HCM create screen<br/>shows what else runs in the chosen area"] --> Check
    Draft["Draft<br/>owner sees a preview, then publishes"] --> Check
    Check -- "else: no flag" --> NoFlag["No flag"]
    Check --> Clash["Clash<br/>same days, not a combinable pair"]
    Check --> Combine["Can combine<br/>combinable pair, same days or within 14 days"]
    Clash --> Alert["Alert holders for that area get an email with a calendar file; followers see the feed"]
    Combine --> Alert
    Alert --> A1["[HCM] HCM campaign<br/>Open it in HCM and move it there"]
    Alert --> A2["Other campaign<br/>Owner edits dates in the calendar"]
    Alert --> A3["[HCM] Combine<br/>HCM campaigns: combine in HCM<br/>Other campaigns: propose and accept here"]
```

*Chatbot on every screen answers from this calendar. An owner confirms any change.*

*Campaign flow · 3 sources, 1 check, 2 outcomes, 3 actions*

Read top to bottom: campaigns come in, the check runs district by district, people are told, then owners act.

| Case in one area | Result | Both on HCM | One on HCM, one outside | Both outside |
|---|---|---|---|---|
| Same days, not a combinable pair | Clash | Open it in HCM and move it there. | Both owners are alerted. The HCM owner opens the campaign in HCM, or the outside owner edits dates in the calendar. | Either owner edits dates in the calendar. |
| Same days, combinable pair | Can combine | Open the campaign in HCM and combine them there. | The outside owner proposes, the HCM owner accepts, then applies it in HCM. | Propose and accept in the calendar. |
| Combinable pair within 14 days | Can combine, with a suggestion to align dates | The suggestion links to the campaign in HCM. | It goes as a proposal, and the HCM owner applies any change in HCM. | If accepted, both campaigns take the agreed dates. |
| Anything else | No flag | No flag | No flag | No flag |

Whoever fixes a clash does it where the dates live: the calendar never edits an HCM campaign, so any change to one goes through HCM. Campaigns in different areas never clash. A state or national campaign is expanded to the areas at the check level before the check, so the result names the exact areas shared. The 14 days and the list of combinable pairs are settings the country administrator controls.

## The experience

Everyone lands on the same home, whatever their intent: pick a country, then see Happening now, Upcoming in your country, and Near you once a place is set. The intent only adds actions on top of that one home, so nobody has to choose a mode first. Every message names the area and the dates in plain words.

| Intent | What the same home adds for them |
|---|---|
| Just view | Nothing extra. Filters, campaign pages and the shared report. |
| View and have it in my calendar | Follow on every card, add to my calendar, subscribe to this view, and an alerts bell. |
| Add and manage | An Add a campaign button, a Your campaigns row, and clashes that need your action at the top. |
| Set up | A country status banner (area list, sources, names to match) until setup is done, then the settings page. |

| Screen | Who uses it | What is on it |
|---|---|---|
| All campaigns | Everyone | A calendar and list of every published campaign. Filters for area, dates and intervention. Status badge and source label on each card |
| District page | District officers, planners | "What is coming to my area", with new, clashing and combinable campaigns at the top, a Nearby group, a Set my place box (search, or use my current location) and a button to add the area to my calendar |
| Campaign page | Everyone | Intervention, districts covered, owner, status, a small timeline of its events, a history of changes with who and when, follow, and add to my calendar |
| Add a campaign | Partner planners | First question: where is it run? HCM (sign in and allow access on HCM, then pick from your HCM list), another platform (a few questions, then one CSV template) or none (a short form). Areas are picked from the country's list. Save as draft, see a preview check, then publish |
| Clash or combine card | Owners, coordination body | The district, the dates, the two campaigns and the reason. Owners choose: mark as clash, or propose to combine. The other owner accepts or declines |
| Feed | Followers | What changed in the campaigns you follow, newest first, with a short before and after |
| Alert email | District officers | One short message: what, where, when, with a calendar file attached |
| Country setup | Administrator | Pick the area list from the integrated ones, connect sources, confirm area names that need matching, set the check level, 14-day window and combinable pairs, add officer emails |
| HCM create screen | HCM planners | After picking the area, a panel shows what else is running there on those dates |

Three things keep it simple. Viewers never need an account. A campaign has one owner, and only that organisation edits it. Anything that needs a fix links straight to the place to fix it: HCM for an HCM campaign, the edit screen for any other.

Two mechanics to know. A calendar subscription is pulled by the user's calendar app on its own schedule, and Google Calendar can take up to 12 to 24 hours to show a change, so urgent changes also go by email. Following is for campaigns only; area alerts are for a place and width the person chooses, and district officers use the same alerts, pre-subscribed by the administrator.

## Deliverables mapped to the brief

Each of the brief's ten baseline deliverables has a named piece of the build, and following a campaign is the one stretch item added on top.

| # | Baseline deliverable | What we build | Depends on |
|---|---|---|---|
| 1 | HCM campaigns appear without manual entry | An adapter that reads HCM campaigns live, or from an export in HCM's real data shape. The README says which | HCM access or a sample file |
| 2 | Partners add campaigns with low effort | Pre-filled campaigns from connected sources, a short form for any other campaign with areas picked from the list, and one fixed CSV template. Works for any intervention. Unmatched names go to the administrator's confirm list | The area list |
| 3 | Common, tool-neutral record | Name, intervention, areas covered at the check level, events with start and end dates, owner, status and source system, plus source ID, date precision and an optional link to the full plan | None |
| 4 | One view, filters and a district view | All-campaigns calendar and list with area, date and intervention filters, and a "what is coming to my district" page | Items 1 to 3 |
| 5 | Overlaps detected and explained | The per-district check with the rule table, the 14-day window and the combinable-pairs list. Each result names the district and the reason; owners mark clash or combine | Item 3, the pairs list |
| 6 | Reaches people outside the tool | A calendar subscription for a district view and a downloadable calendar file for a campaign, for Google Calendar and Outlook | Items 3 and 4 |
| 7 | At least one notification | Email to the district officer on a clash, a chance to combine or an upcoming campaign, with the calendar file attached | Items 5 and 6, officer emails |
| 8 | Basic ownership rules | A login per signed-in organisation. An organisation edits only its own campaigns and everyone can view | Partner logins |
| 9 | Telemetry | Logged events: partners active, share of campaigns from outside HCM, updates after a change, clashes flagged and acted on, subscriptions and exports | The rest of the build |
| 10 | Runnable and reusable | A public repo, a README, a realistic seed dataset and an open licence. The brief's open-licence line is the author's assumption, so confirm it | Everything |

**Stretch items chosen:** following a campaign with an activity feed, tagging, a shared report for donors, a stale-data nudge, a chatbot and a load heatmap. HCM in the flow (sign-in through HCM, a link back to fix a clash, and the preview on the create screen) goes beyond the baseline and shows the build leverages HCM. AI combine suggestions, SMS and WhatsApp and a meeting mode are not planned.

**The seed data** has to demonstrate the whole story: one clash, one chance to combine, two campaigns in different states that correctly do not clash, one HCM campaign and one external campaign in the same district.

## Competitor and similar-product check

The need is real and well documented, but the tools found each cover one programme, one country or one moment in time; none found is a live, cross-organisation calendar that warns district officers.

| Product | What it is | Gap for this use | What we take |
|---|---|---|---|
| Health Campaigns Intelligence Hub (HCE Coalition, Linksbridge) | Public cross-disease database with calendar views. Statuses include planned, forecast and completed | Centrally curated and shown by month. No partner editing or alerts were seen, and reuse terms are not stated | The status vocabulary, one event shared by several interventions, and a source to import with attribution |
| Co-delivery opportunity tool (Linksbridge with the IA2030 workgroup) | An algorithm that spots campaigns that could be delivered together, using Hub data, for seven countries from 2019 to 2023. It found missed combinations in over half of the campaigns analysed | A look back at past campaigns. The page does not describe a live shared calendar | Proof that the combine idea is worth checking. Ours runs forward, on plans, per district |
| WHO AFRO polio calendar | Public calendar with round dates, target populations and exports | Polio only | The best candidate for the one external source, with exact dates |
| RBM campaign dashboard and ESPEN planner | Malaria and neglected tropical disease trackers | One programme each. The Ethiopia ESPEN view stopped at 2025 | Status wording and planning fields |
| OCHA who-does-what-where (3W, 4W with "when") | The humanitarian standard for who works where. Partners report on shared templates, and the result is used to spot overlaps and gaps, though only roughly | Periodic reports compiled by a coordinator, not a live check. Humanitarian, not health campaigns | Standard vocabulary and coded places. Mark activities planned or completed. UNHCR's guide advises not making partners resubmit data that already exists, which is why we pull HCM and an external source in |
| DHIS2 health campaigns | Platform for campaign planning, field data and monitoring. The vendor says more than 25 ministries have used it | Manages one country's campaign data. The page describes no cross-organisation calendar | Its organisation unit hierarchy is a possible alternative source for the area list |
| Teamup (a generic shared calendar) | Shared calendars with nine permission levels and read-only feeds for Google Calendar or Outlook | No geography, no clash rules, no health context | Read-only sharing by link and subscription feeds |
| DIGIT HCM Console | The system that creates campaigns. Its v0.2 release notes list an Update Dates feature for upcoming or ongoing campaigns | Sees only HCM campaigns | The reason we link to it for fixes, and the home of the create screen preview |

What the check supports:

- **The problem.** A November 2026 Clinton Health Access report says each campaign is usually planned, funded and run by a separate disease programme with its own calendar, budget and data.
- **Email as well as a calendar feed.** Subscribed calendars are pulled by the calendar app on its own schedule. Google says changes can take up to 12 hours, and other reports say longer, so urgent changes also go by email.
- **A gap, not a proof.** In this check I did not find a live cross-organisation campaign calendar with district alerts. That is what the searches returned, not proof that none exists.

Engineering checks at build time, not UX questions: how HCM sends a person through sign-in and permission and returns their campaigns, which HCM pages the clash card links to, and whether HCM's boundary service can be called from outside without HCM credentials.

## Risks, open questions and sources

The biggest risk is the area list: without HCM's hierarchy or a sample of it, the per-district check has nothing to run on.

### Risks

- **Area list.** If HCM's hierarchy is not available, seed one or two countries from an open boundary set and keep the four-column file format (code, name, parent code, level name). Check each dataset's licence. GADM does not allow redistribution without permission, so keep it out of the repo. geoBoundaries is open, but its licences vary by boundary.
- **False clashes.** An external record that only says "Kogi State" expands to every district in it. Label such records area-wide and show them apart from district-precise ones.
- **Coarse dates.** The Hub shows months, so a month-only record can raise only a possible clash, never a same-days clash.
- **Duplicates.** The same campaign may arrive from HCM and from an aggregator. HCM wins, matched on country, intervention and overlapping dates.
- **Calendar lag.** Subscribed calendars can take hours to show changes. Urgent changes go by email.
- **HCM wording.** The brief calls the calendar tool-neutral and outside DIGIT. Putting HCM in the flow is our choice to show leverage, so confirm whether any rule requires it.
- **Self-reported entries.** A form entry cannot be proved true. The safeguards are the signed-in organisation, own-campaigns-only editing, a duplicate warning and a visible source label on every record.
- **Matching names.** A partner's area name may map to more than one place, such as a catchment spanning two LGAs. The administrator decides, and a wrong match gives a wrong or missing clash.

### Open questions

- [ ] Can the HCM team share a boundary export or API access for one country?
- [ ] Engineering check: which HCM pages does the clash card link to in the version being used?
- [ ] Where do district officers' email addresses come from: HCM, or entered by the administrator?
- [ ] Which external source is pulled first, and are its reuse terms acceptable? The WHO AFRO polio calendar is the suggested start.
- [ ] Is the open licence confirmed? The brief calls it the author's assumption.
- Engineering check: can HCM send a person through its own sign-in and permission step for this tool and return their campaigns? HCM asks for the permission, so we never look an email up.
- Which event types does the check use? The default is delivery events only, not yet confirmed.
- Which geocoder looks up a place for Set my place, and are its usage terms acceptable?

### Sources

- The Shared Health Campaign Calendar brief and the verified public calendar inventory of 21 December 2026, both provided with the request, and the whiteboard sketch.
- Co-delivery opportunity tool, HCE Coalition webinar page
- OCHA Information Management Toolbox: who does what where
- UNHCR Emergency Handbook: partner reporting for 3W, 4W and 5W
- DHIS2 health campaigns
- Clinton Health Access Initiative: digitizing health campaigns
- Teamup access permission levels
- Google Calendar feed refresh delay
- GADM licence and geoBoundaries
- DIGIT documentation for HCM Console and the boundary service, seen in search results; some pages returned not found when opened.

---

# 1. Set up (country administrator)

The administrator gives a country its area list, its sources and its rules once, so everyone else never meets a hierarchy.

| Works on | Problem addressed | Main output |
|---|---|---|
| The country | An empty calendar with nothing to check against | An area list, connected sources and the check rules |

## Purpose and problem addressed

Without an area list and sources the calendar shows nothing and the check has nothing to run on. Setup fixes both, once per country, so nobody else ever meets a hierarchy.

The administrator is the only person who sees area lists, levels and matching. Until a country is set up, viewers can still see its campaigns in a country-only list.

## Journey

1. Sign in with an email address and a one-time code.
2. Choose the country. See the area lists available for it (HCM's tree, DHIS2, public sources), each with its source, level names, number of places and last update.
3. Preview the chosen list: the count at each level and the first ten places. Confirm it.
4. Pick the check level (the level where a campaign is delivered, for example LGA in Nigeria). Screens use the country's own word for it.
5. Connect sources: HCM (live, or a sample file in HCM's data shape, labelled as such) and one outside source (the WHO AFRO polio calendar, read-only and labelled).
6. Confirm the area names that did not match, once.
7. Set the rules: the 14-day window, the combinable pairs, and which event types the check uses (delivery by default).
8. Tie each district officer's email to an area, so they are pre-subscribed to alerts.
9. The setup banner on the home clears and the Near you row starts working.

**Set up: from an empty country to a working calendar**

```mermaid
flowchart LR
    A["Pick country<br/>sign in by code"] --> B{"List found?"}
    B -- yes --> C["Confirm list<br/>best one pre-picked"]
    B -- no --> U["Upload one file<br/>4 columns"] --> C
    C --> D["Pick check level<br/>country's own word"]
    D --> E["Connect sources<br/>HCM, one outside"]
    E --> F{"All matched?"}
    F -- no --> P["Pick the place<br/>saved for next time"] --> G
    F -- yes --> G["Rules, officers<br/>window, pairs, emails"]
    G --> R["Ready<br/>Near you works"]
```

*Set up flow · 2 decisions.* The administrator does this once per country. A name that does not match is picked by hand and remembered.

## Rules

| Rule | Detail |
|---|---|
| One area list per country | The confirmed list is the only one used. Changing it later re-runs matching, and campaigns whose areas no longer match go back to "areas not checked yet" |
| One check level per country | Default is the level called district. The word shown on screens is the country's own |
| Sources are read-only and labelled | Every record shows its source. HCM wins on duplicates, matched on country, intervention and overlapping dates |
| Matching | Exact code first, then exact name, then the administrator's pick. A pick is saved and applies to the same name next time |
| Nothing is merged silently | A name that cannot be matched stays on the "needs matching" list, and its campaign stays a draft until it is resolved |
| Settings are per country | Window, combinable pairs and event types are stored with the country and can be changed any time |

## Screens

| ID | Screen | What is on it | Status |
|---|---|---|---|
| S1 | Country and area list | Country search, then one card per available area list with source, levels, count, updated date | New |
| S2 | List preview | Count per level, first ten places, check level picker, Confirm | New |
| S3 | Sources | HCM (live or sample), outside source on or off, last read time, source label | New |
| S4 | Names to match | Table: name from the source, suggested place, Accept or Pick another | New |
| S5 | Rules | Window in days, combinable pairs (add or remove), event types the check uses | New |
| S6 | Officers | Table: email, area, alerts on, Add | New |

**S1, area list picker:**

```
+--------------------------------------------------+
| Set up Nigeria                       [Sign out]  |
| Country: [ Nigeria              v ]              |
+--------------------------------------------------+
| Area lists available                             |
| +----------------------+ +----------------------+|
| | HCM tree             | | DHIS2                ||
| | State > LGA > Ward   | | Region > District    ||
| | 774 LGAs  Upd 3 Dec  | | 1,204 units Upd 1 Nov||
| | [ Preview ]          | | [ Preview ]          ||
| +----------------------+ +----------------------+|
| | Public source        | | Upload my own file   ||
| | Admin level 2        | | code, name, parent,  ||
| | CC BY, check terms   | | level name           ||
| +----------------------+ +----------------------+|
+--------------------------------------------------+
```

*S1 area list picker mock-up: the best list is pre-selected (HCM tree marked "Suggested"), the administrator confirms with "Preview and confirm". Viewers never see this screen.*

The counts and dates in this wireframe are examples. The cards are built from whatever lists we find for the chosen country. "Upload my own file" is the last option, for a country with no list.

We pre-select the best list for the country, with HCM's tree first if it exists. The administrator only confirms. Viewers never see this screen.

**S4, names to match:**

```
+--------------------------------------------------+
| 3 names need matching                            |
| From source       Suggested place      Action    |
| Kinondoni MC      Kinondoni, Dar es    [Accept]  |
|                   Salaam               [Other]   |
| Ilala Municipal   Ilala, Dar es Salaam [Accept]  |
| Temeke Hosp. Zone (no suggestion)      [Pick]    |
+--------------------------------------------------+
```

## If it goes wrong

| Situation | What the product does |
|---|---|
| No area list exists for the country | The administrator uploads one file with four columns: code, name, parent code, level name. Until then the country runs in country-only mode |
| HCM cannot be reached | Use the sample export in HCM's data shape, labelled as a sample, and say so in the README |
| A source gives only a state, not districts | Label the record area-wide, expand it to the districts under it, and show it apart from district-precise records |
| Two places share a name | Suggestions show the parent, for example "Kinondoni, Dar es Salaam" |
| The administrator changes the list later | Matching runs again and affected campaigns return to "areas not checked yet" |
| No administrator has set the country up | Viewers see the country-only list with a note, and the Near you row is hidden |
| A source's reuse terms are unclear | Keep the source off by default and show its terms on S3 until the administrator accepts them |

---

# 2. Add and manage (signed-in organisation)

An organisation adds or confirms its campaigns, sees problems before publishing, and acts on clashes.

| Works on | Problem addressed | Main output |
|---|---|---|
| One campaign at a time | Campaigns are planned in separate tools, so nobody sees the others | A published campaign with its areas and events, checked per area |

## Purpose and problem addressed

A person from an organisation adds the campaign they run, or fixes one that clashes. The first question decides how much they type: if they run it on HCM Console the calendar pre-fills it, otherwise they use a short form or one CSV file.

We do not ask for microplans or checklists. Those stay in the source tool and are linked.

## Journey

1. Sign in (email and one-time code). Pick the country, and the organisation name once.
2. Choose: **Where do you run this campaign?** HCM Console / another platform / none.
3. HCM: go to HCM, sign in and allow access there, then come back and pick the campaign from the list. The record is pre-filled.
4. Another platform: answer three questions (which platform, how the campaigns can be fetched, which level it uses), then upload the one fixed CSV template.
5. None: fill the short form (name, type of campaign, areas, events with dates).
6. Review the areas (search with chips, only from the list) and the events.
7. Save as a draft. See the preview check for each area.
8. Publish. The campaign enters the feed, the checks and the alerts.
9. If a clash is flagged, act on it (see the rules below).

**Add a campaign: choose the path, check as a draft, then publish**

```mermaid
flowchart TD
    Q{"Where do you run it?"}
    Q --> H["[HCM] HCM Console<br/>sign in and allow on HCM, pick from your list"]
    Q --> O["Another platform<br/>3 questions, then one fixed CSV template"]
    Q --> N["No platform<br/>short form: name, type, areas, events, dates"]
    H --> R["One record<br/>areas only from the list, dates valid, duplicate warning, source label"]
    O --> R
    N --> R
    R --> D["Save as draft<br/>visible only to you"]
    D --> P{"Preview: clash?"}
    P -- no --> Pub["[HCM] Publish<br/>alerts go out"]
    P -- yes --> F["Fix it<br/>open it in HCM, edit dates, or propose combine"]
    F -- check again --> D
```

*Add and manage flow · 2 decisions, 1 loop.* The first question decides how much the person types. A clash can be published, but it stays flagged for everyone.

## Rules

| Rule | Detail |
|---|---|
| Source label | Every campaign shows HCM, Outside platform or Self-reported. Self-reported cannot be proven, and the label says so |
| Areas only from the list | A name that is not on the list goes to "needs matching". The campaign stays a draft until it is resolved |
| Draft is private | A draft is visible only to its owner. It can run a preview check, and it sends no alert |
| Dates | Must be valid, end on or after start. A month-only date is stored with precision "month" and is not checked per day |
| Duplicate warning | Same country, intervention and overlapping dates as an existing campaign shows a warning. HCM wins if both exist |
| Events | Optional: planning, training, delivery, supervision, review. One event by default. Campaign dates come from the events |
| Owner | Only the owner's organisation can edit. Others see it read-only |
| Act on a clash, HCM campaign | Open HCM's update-dates page from the clash card. The calendar never edits an HCM campaign |
| Act on a clash, other campaign | Edit the dates in the calendar, or propose a combine and the other owner accepts |
| Tags | Free tags on a campaign, for example "polio" or "flood response" |
| Stale nudge | Email the owner when a published campaign has no change and its end date has passed or it has not been touched for 60 days |

## Screens

| ID | Screen | What is on it | Status |
|---|---|---|---|
| A1 | Where do you run this? | Three cards: HCM Console, another platform, none | New |
| A2 | HCM connect | Redirect to HCM to sign in and allow, list of HCM campaigns, Use this one | New |
| A3 | Other platform | Three questions, then the CSV template download and upload | New |
| A4 | Campaign form | Name, type, areas (search with chips), events table, more-details link, tags | New |
| A5 | Preview check | Per area: Clash, Can combine or No flag, with the other campaign named | New |
| A6 | Clash card | The two campaigns, the days, the choices: update in HCM, edit dates, propose combine | New |
| A7 | My campaigns | Table with status, source, last change, nudges | New |
| A8 | CSV result | Rows accepted, rows rejected with the reason, download the rejected rows | New |

**A1, where do you run this:**

```
+--------------------------------------------------+
| Add a campaign in Tanzania                       |
| Where do you run this campaign?                  |
| +----------------+ +----------------+ +--------+ |
| | HCM Console    | | Another        | | None,  | |
| | Pick it from   | | platform       | | I will | |
| | your list      | | Upload a file  | | type it| |
| +----------------+ +----------------+ +--------+ |
+--------------------------------------------------+
```

**A5, preview check:**

```
+--------------------------------------------------+
| SMC round 2   5-9 Mar   Draft                    |
| Area          Result        Other campaign       |
| Kinondoni     CLASH         Measles, 5-8 Mar     |
| Ilala         CAN COMBINE   Vitamin A, 7-11 Mar  |
| Temeke        No flag       -                    |
| [ Fix dates ] [ Propose combine ] [ Publish ]    |
+--------------------------------------------------+
```

*A5 preview check mock-up — the draft is checked per area before it goes out:*

| Area | Result | Other campaign |
|---|---|---|
| Kinondoni | Clash | Measles, 5 to 8 Mar (HCM) |
| Ilala | Can combine | Vitamin A, 7 to 11 Mar (outside) |
| Temeke | No flag | none |

*"You can publish with a clash. It stays flagged for everyone." Buttons: Fix dates · Propose combine · Publish. (SMC round 2, delivery 5 to 9 Mar 2027, Draft.)*

The check rules per area are in the flow section of the main tab, so they are not repeated here.

## If it goes wrong

| Situation | What the product does |
|---|---|
| HCM sign-in is cancelled, or access is refused | Say so in plain words, offer the form or the CSV template, and log it |
| Access is allowed but no campaigns are visible | Say so, and offer the form or the CSV template |
| HCM list is empty | Offer the form |
| CSV has bad rows | Accept the good rows as drafts, reject the others with the row number and the reason |
| CSV uses a name not on the list | The row goes to "needs matching", not rejected |
| Dates end before they start | Block save and mark the field |
| Campaign has no events | Treat it as one delivery event with the campaign dates |
| State or national campaign | Expand to the areas under it. Show "covers 31 areas" and let the owner remove some |
| Same campaign appears from HCM and an outside source | Keep the HCM record, link the outside one as a duplicate |
| HCM campaign dates change after a combine was accepted | Flag the pair as "no longer aligned" and email both owners |
| Owner leaves the organisation | The organisation administrator reassigns the campaign |
| Someone claims a campaign that is not theirs | Show the source label. A report link sends it to the country administrator, who can unpublish it |
| Publish with an unresolved clash | Allowed. The clash stays flagged and is visible to everyone |

---

# 3. Just view (no login)

Anyone sees what is live, upcoming and near them, with no account.

| Works on | Problem addressed | Main output |
|---|---|---|
| The country and a chosen place | Nobody can see what is running or coming near them | A home with Happening now, Upcoming and Near you |

## Purpose and problem addressed

Anyone, with no login, can see what is running. This is the same home every intent gets, like an events app: pick a country, then say where you are.

The country list needs only the country, so it works even when no area list has been set up.

## Journey

1. Open the calendar. Pick a country (it is remembered in the browser).
2. "Where in Tanzania are you?" Type a place, or tap "use my current location". Skipping is fine.
3. See three rows: Happening now, Upcoming in your country, and Near you (with a Nearby group of other areas under the same parent).
4. Filter by type of campaign, source or date range with chips.
5. Open a campaign: its areas, events, dates, owner, source label, the link to more details, and other campaigns in the same area on the same days.
6. Optionally Follow it or turn on alerts (that is intent 4).

**Just view: pick a country, say where you are, see what runs near you**

```mermaid
flowchart TD
    A["Pick country<br/>remembered"] --> B["Where are you?<br/>search, location, skip"]
    B --> C{"Area list set up?"}
    C -- yes --> H["Home with Near you<br/>Now, Near you, Upcoming"]
    C -- no --> L["Country list only<br/>Near you hidden"]
    H --> P["Campaign page<br/>dates, areas, source, flags"]
    L --> P
    P --> F["Follow it<br/>dates go to my calendar"]
    P --> M["Alert me<br/>see In my calendar"]
    P --> Bot["Ask the chatbot<br/>what runs near me?"]
```

*Just view flow · 1 decision.* A country with no area list still works: viewers see the country list and Near you is hidden.

## Rules

| Rule | Detail |
|---|---|
| Country comes first | Chosen once. Needed for every list |
| Place is optional | Search over the area list. Only the chosen area is stored, never coordinates |
| Current location | Used once to find the area, then thrown away. Geocoder provider and terms are an open question |
| Near you | Means the chosen area, plus other areas under the same parent. No kilometre radius, because we do not hold centre points |
| Only published campaigns | Drafts never show |
| Source and date shown | Each card shows source label and "last changed" |
| Chatbot | Answers from the calendar's own data and names the campaigns it used. Read only here |

## Screens

| ID | Screen | What is on it | Status |
|---|---|---|---|
| V1 | Country picker | Country search and a list. Remembered | New |
| V2 | Where are you | Place search, use my location, skip | New |
| V3 | Home | Happening now, Upcoming, Near you, filter chips, chatbot button | New |
| V4 | Campaign page | Name, dates, areas, events, owner, source, more-details link, same-area campaigns, Follow, Add to my calendar | New |
| V5 | Area page | Everything running in one area, clash and combine flags | New |

**V3, home:**

```
+--------------------------------------------------+
| Tanzania   Near: Kinondoni          [ Ask ] (bot)|
| [All] [SMC] [Polio] [Measles]   [This month v]   |
+--------------------------------------------------+
| Happening now                                    |
| [ Measles round | Ilala | to 8 Mar | HCM ]       |
+--------------------------------------------------+
| Near you                                         |
| [ SMC round 2 | Kinondoni | 5-9 Mar | HCM ]      |
| Nearby: Ilala, Temeke                            |
+--------------------------------------------------+
| Upcoming in Tanzania                             |
| [ Vitamin A | 7-11 Mar ] [ Polio NID | 20 Mar ]  |
+--------------------------------------------------+
```

*V3 home mock-up — the same for every intent, country first, then near you:*

- **Header:** Tanzania · Near: Kinondoni (change) · *Ask the bot*
- **Chips:** All · SMC · Polio · Measles · This month
- **Happening now:** Measles round — Ilala, until 8 Mar — `HCM`
- **Near you:** SMC round 2 — Kinondoni, 5 to 9 Mar — `HCM`; Vitamin A round — Kinondoni, 7 to 11 Mar — `Combine`
- Nearby areas: Ilala, Temeke
- **Upcoming in Tanzania:** Polio round — Whole country, 20 Mar — `Outside`; School deworming — Temeke, 2 to 6 Apr — `Outside`
- Footer: Alert me about Kinondoni | Subscribe to calendar feed · No login needed to view

**V4, campaign page** *(mock-up with the chatbot — everything about one campaign)*:

- **SMC round 2** — `Published` · `Source: HCM`
- Malaria chemoprevention, State health department
- Buttons: Follow · Add to my calendar · Open in HCM
- Places: Kinondoni, Ilala · Dates: 1 to 20 Mar 2027 · Plan: Link to full plan

| Events | |
|---|---|
| 1 to 3 Mar | Training |
| 5 to 9 Mar | **Delivery (the check runs on this)** |
| 10 to 11 Mar | Supervision |
| 20 Mar | Review |

- **Can combine in Kinondoni** (green card): Vitamin A round (NGO, outside source) delivers 7 to 11 Mar. It overlaps 7 to 9 Mar, and SMC plus vitamin A is a combinable pair. *[Propose to combine]*
- **What changed:** Today: delivery moved from 4 to 8 Mar to 5 to 9 Mar by the state health department
- **Chatbot** (answers from this calendar only):
  - Q: "Does this clash with anything?"
  - A: "No clash. Vitamin A (NGO) overlaps 7 to 9 Mar in Kinondoni, and the pair can combine. Used: Vitamin A round (outside source)"
  - Suggestions: "What else runs in Ilala in March?" · "Alert me about Kinondoni"

The green card appears only when the check finds a combinable pair in the same area. The chatbot answers from the calendar, names the campaigns it used, and never changes anything without a signed-in owner.

**V6, load heatmap** *(stretch, after the baseline works)* — where campaigns pile up, by area and week:

*Dar es Salaam, March to April 2027 · Grid / Map (Map only when the area list has shapes)*

| Area | 1 Mar | 8 Mar | 15 Mar | 22 Mar | 29 Mar | 5 Apr | 12 Apr | 19 Apr |
|---|---|---|---|---|---|---|---|---|
| Kinondoni | **3+ (clash)** | 1 | | | | | | |
| Ilala | 2 | 1 | | | 1 | | | |
| Ubungo | 1 | 1 | 1 | | | | | |
| Temeke | | | | | | 1 | 1 | |
| Kigamboni | | | | 1 | 1 | | | |

*Legend: delivery campaigns 0 / 1 / 2 / 3 or more; red outline = clash. Tap a cell to open that area and week. Filters: type of campaign, source. Counts use delivery events only. Months without exact days are not counted.*

Rows are areas under the person's chosen parent, columns are weeks. The colour is the number of delivery campaigns, and a red outline marks a clash. The grid works for every country because it needs no shapes. A map of the same numbers is an optional layer, shown only when the country's area list comes with shapes. Anyone can view it with no login.

## If it goes wrong

| Situation | What the product does |
|---|---|
| Location refused | Go to the place search. If skipped, show the whole country |
| Place name is ambiguous | Show the parent next to each name |
| Place not on the list | Say so and offer the nearest parent, or the whole country |
| No campaigns near the place | Show "nothing near you" and the country list underneath |
| No area list set up for the country | Hide Near you, show the country list, show "this country is not set up yet" |
| Campaign has month-only dates | Show "March 2027, dates to be confirmed" |
| Many campaigns on one day | Group by type, with a count and a "show all" |
| Source has gone stale | Show "last updated" on the card in plain words |
| Chatbot does not know | Say so, and point to the filter chips. It never makes up a campaign |

---

# 4. View and have it in my calendar (email only)

The calendar comes to the person: alerts, a feed and follow, with only an email address.

| Works on | Problem addressed | Main output |
|---|---|---|
| A chosen place and width, or a followed campaign | Nobody hears about a campaign near them unless they check | An email with a calendar file, plus the same items in the feed |

## Purpose and problem addressed

District officers and many others never log in. This intent needs only an email address. They pick a place and a width, verify once, and from then on campaigns, clashes and changes arrive in their inbox and in their calendar.

The administrator can pre-subscribe officers, who use the same mechanism.

## Journey

1. Open any area page, or the bell, and choose **Alert me**.
2. Pick the place and the width: just my area, areas in my region, or the whole country.
3. Enter an email address. Tick Add delivery days to my calendar if wanted.
4. Open the verification email and confirm once.
5. Receive an email for each new campaign, clash, can-combine and change in that scope, with a calendar file and an unsubscribe link.
6. Optionally subscribe to the calendar feed (ICS link) so the dates appear without opening any email.
7. Optionally Follow a single campaign: the delivery days go into the follower's calendar and its changes appear in the feed.

**In my calendar: verify once, then campaigns come to you**

```mermaid
flowchart TD
    A["Alert me<br/>from any area page"] --> B["Place and width<br/>area, region, country"]
    B --> C["Email address<br/>calendar toggle"]
    C --> V["Verify link<br/>sent by email"]
    V --> Q{"Confirmed?"}
    Q -- no --> X["Nothing sent<br/>deleted after 7 days"]
    Q -- yes --> S["Alerts start<br/>scope as chosen"]
    S --> E["Emails arrive<br/>new, clash, change"]
    E --> F1["Calendar file<br/>same event updates"]
    E --> F2["Feed and bell<br/>same in the product"]
    E --> F3["Unsubscribe<br/>one link, no login"]
```

*Alerts flow · 1 decision.* No account is needed. Nothing is sent until the address is verified.

## Rules

| Rule | Detail |
|---|---|
| No place chosen | The alert covers the whole country, and the signup says so: "You will get an email for every new campaign in Tanzania. Pick a place to get fewer." |
| Verify once | An address that has not confirmed receives nothing |
| Unsubscribe | One link in every email, no login. Takes effect at once |
| Follow is for campaigns only | Alerts are for places. They are separate |
| Calendar file | One ICS file per email. Changes send an updated file with the same event ID, so it updates instead of duplicating |
| Feed is a pull | Google Calendar can take 12 to 24 hours to refresh a feed, so urgent changes also go by email |
| Not planned | SMS and WhatsApp. They appear only in the idea list |
| Batching | At most one digest per day for non-urgent changes. A clash is sent at once |
| Same mechanism for officers | Pre-subscribed by the administrator with the same settings |

## Screens

| ID | Screen | What is on it | Status |
|---|---|---|---|
| M1 | Alert me | Place, width, email, calendar toggle, the whole-country sentence | New |
| M2 | Check your email | Message that a link was sent, resend | New |
| M3 | My alerts | List of alerts with place, width, pause and delete | New |
| M4 | Bell and feed | Cards: New, Changed, Clash, Can combine, with time and campaign | New |
| M5 | Calendar subscribe | ICS link, copy button, how to add to Google, Outlook and Apple | New |
| M6 | Unsubscribe | One page, one button, "you are unsubscribed" | New |

**M1, alert me:**

```
+--------------------------------------------------+
| Alert me about campaigns                         |
| Where:    [ Kinondoni             v ]            |
| How wide: (o) Just my area                       |
|           ( ) Areas in my region                 |
|           ( ) Whole country                      |
| Email:    [ asha@example.org     ]               |
| [x] Add delivery days to my calendar             |
| [ Send me alerts ]                               |
+--------------------------------------------------+
```

*M1 alert me mock-up — a place, a width and an email, nothing else. Where: Kinondoni, Dar es Salaam. Footnote: "No place chosen means the whole country: you get an email for every new campaign in Tanzania. Pick a place to get fewer."*

**M4, feed:**

```
+--------------------------------------------------+
| Activity                                         |
| CLASH   Kinondoni  SMC and Measles, 5-8 Mar  2h  |
| CHANGED Vitamin A moved to 9-13 Mar          1d  |
| NEW     Polio NID, whole country, 20 Mar     3d  |
+--------------------------------------------------+
```

## If it goes wrong

| Situation | What the product does |
|---|---|
| Verification email bounces | Mark the alert unverified, show it in M3, send nothing more |
| The person never verifies | Delete the alert after 7 days |
| Email is mistyped | The verification goes to the wrong person, who cannot confirm it. Nothing is sent |
| Someone else subscribes an address | Verification stops it. The unsubscribe link also stops it |
| Calendar does not update | Say "may take up to 24 hours". The email still carries the change |
| A campaign is removed | Send a cancel event so it disappears from the calendar |
| Many alerts in a day | Send one digest, except clashes |
| Area list changes later | Alerts are kept and re-matched. Any that cannot be matched ask the person to pick again |
| Whole-country alert in a busy country | Offer a narrower place in each email footer |

---

# Emails and chatbot

Every email has one structure, and the chatbot answers from the calendar's own data.

## One email structure for all

Every email uses the same six parts, so people learn where to look.

| Part | What goes there |
|---|---|
| 1. Subject | Type, place, dates: "Clash in Kinondoni: SMC and Measles, 5-8 Mar" |
| 2. First line | What, where, when, in one sentence |
| 3. Why you got it | "You get alerts for Kinondoni." |
| 4. Detail block | The campaigns, areas, days, owners, source label |
| 5. Action | One button, for example Open the clash, or Add to calendar. A calendar file is attached |
| 6. Footer | Change my alerts, Unsubscribe, source and last-updated time |

Wireframe:

```
Subject: Clash in Kinondoni: SMC and Measles, 5-8 Mar
----------------------------------------------------
SMC round 2 and Measles overlap in Kinondoni on 5-8 Mar.
You get alerts for Kinondoni.

  SMC round 2   Dept of Health   HCM        5-9 Mar
  Measles       Partner NGO      Outside    5-8 Mar

  [ Open the clash ]        calendar.ics attached
----------------------------------------------------
Change my alerts | Unsubscribe | Updated 3 Mar 09:10
```

## The emails we send

| # | Email | Trigger | Who gets it | Action button | Calendar file |
|---|---|---|---|---|---|
| E1 | Verify your email | New alert signup | The address | Confirm | No |
| E2 | New campaign | Published in the alert's scope | Alert holders | Open campaign | Yes, new event |
| E3 | Clash | A clash is flagged for an area | Alert holders for that area, both owners | Open the clash | Yes |
| E4 | Can combine | Same days or within 14 days, combinable pair | Both owners, alert holders | Propose or accept combine | Yes |
| E5 | Upcoming campaign | N days before delivery (set per country, default 7) | Alert holders, followers | Add to calendar | Yes |
| E6 | Campaign changed | Dates, areas or status changed | Followers, alert holders | See what changed | Yes, updated |
| E7 | Campaign cancelled | Unpublished or deleted | Followers, alert holders | Open | Cancel event |
| E8 | Stale campaign nudge | Not touched for 60 days or end date passed | The owner | Update or close | No |
| E9 | Combine accepted | The other owner accepts a combine proposal | Both owners | Open the campaign | Yes, new dates |
| E10 | Combine proposal | A proposal sent to the other owner | The other owner | Accept or decline | No |
| E11 | Daily digest | Non-urgent items | Alert holders | Open feed | Yes |

The brief asks for at least one real email triggered by a clash or an upcoming campaign. E3 and E5 cover those. E1 and E9 are sent as real emails too, since they are part of the same sender.

## Chatbot

| Works on | Problem addressed | Main output |
|---|---|---|
| The calendar's own data | People do not want to click through filters | Short answers that name the campaigns used |

A conversational assistant on every screen, for every intent. It is a stretch item: build it only once the baseline works. The filter chips are the fallback.

### Rules

| Rule | Detail |
|---|---|
| Reads for anyone | Questions about what is running, where and when |
| Writes only with a signed-in owner | It fills the form. The owner reviews and publishes. It never publishes by itself |
| Names what it used | Every answer lists the campaigns it came from, with a link |
| No guessing | If the data does not answer, it says so |
| No private data | It never shows a draft that is not the person's own |
| Scope | One country at a time |

### What it does for each intent

| Intent | Examples | What it does |
|---|---|---|
| Set up | "Which area lists exist for Nigeria?" / "Which names still need matching?" | Lists lists and open matches, opens the screen |
| Add and manage | "Can I run SMC on 5 to 9 March in Kinondoni?" / "Add a vitamin A round in Ilala, 7 to 11 March" | Runs a preview check. Fills the form for the owner to review |
| Just view | "What is running in Ilala in March?" | Lists the campaigns |
| View in my calendar | "Any clashes in my area?" / "Alert me about campaigns in Kinondoni." | Reads the clashes. Opens the Alert me form with the place filled in |

Wireframe:

```
+--------------------------------------------------+
| Ask about campaigns                        [x]   |
| You: Can I run SMC 5-9 Mar in Kinondoni?         |
| Bot: No. Measles runs 5-8 Mar in Kinondoni.      |
|      Moving to 9-13 Mar avoids it.               |
|      Used: Measles round (HCM)                   |
|      [ Add it as a draft ]                       |
| [ type a question...                    ] [>]    |
+--------------------------------------------------+
```

### If it goes wrong

| Situation | What the product does |
|---|---|
| The question is not about campaigns | Say it can only answer about the calendar |
| The place is not understood | Ask which place, and show the closest matches |
| The model service is down | Hide the bot, keep the chips |
| It would change something | Always ask the owner to confirm first |

---

# Edge cases

The awkward situations the build has to handle, and what the product does in each.

Each row says what happens, so a builder does not have to guess. Edge cases that belong to one intent are also in that intent's tab. This tab collects them in one place.

## Places and names

| Case | What the product does |
|---|---|
| No area list for the country | Country-only mode. The administrator uploads one four-column file |
| Area list changes after campaigns exist | Re-match. Unmatched campaigns go back to "areas not checked yet" |
| Two places share a name | Show the parent next to the name |
| A name does not match | It goes to "needs matching". The campaign stays a draft |
| Country uses a different check level | The level is a country setting. Screens use the country's word |
| A state or national campaign | Expand to the areas under it. The owner can remove some |
| Location refused or wrong | Fall back to the place search, then to the whole country |

## Dates and events

| Case | What the product does |
|---|---|
| Month-only date | Store with precision "month". Not checked per day. Shown as "dates to be confirmed" |
| End before start | Block save |
| No events | One delivery event with the campaign dates |
| Events overlap inside one campaign | Allowed. Only delivery events count for the check by default |
| Dates change after a combine was accepted | Flag as no longer aligned. Email both owners |
| Campaign spans a year end | Works the same. Dates are stored in full |

## Sources and duplicates

| Case | What the product does |
|---|---|
| Same campaign from HCM and outside | HCM wins. The outside one is linked as a duplicate |
| Two outside sources disagree | Show both with their labels. Do not merge |
| HCM unreachable | Sample export in HCM's data shape, labelled as a sample |
| Source stops updating | Show last updated. Email the administrator |
| Source reuse terms unclear | Keep it off until the administrator accepts the terms |
| Self-reported campaign is false | Source label says self-reported. A report link goes to the administrator, who can unpublish |
| HCM sign-in refused, or no campaigns visible | Offer the sample file or the form |

## Checks and clashes

| Case | What the product does |
|---|---|
| Same days, not a combinable pair | Clash |
| Same days, combinable pair | Can combine |
| Combinable pair within 14 days | Can combine, with a suggestion to align dates |
| Anything else | No flag |
| Different areas | Never a clash |
| Clash on an HCM campaign | Fix on HCM's update-dates page. The calendar never edits it |
| Combine proposal ignored | Remind the other owner once after 3 days, then leave it open |
| Both campaigns are drafts | The preview check runs for each owner only. Nothing is sent |

## People and email

| Case | What the product does |
|---|---|
| Owner leaves | The organisation administrator reassigns |
| Bounced email | Mark the alert unverified. Send nothing more |
| Unsubscribed person signs up again | Treated as a new signup with verification |
| Calendar feed is stale | Say it may take up to 24 hours. The email carries the change |
| Person is on whole-country alerts and gets too many | A narrower place is offered in each footer |
| Verification never confirmed | Delete after 7 days |

## Chatbot

| Case | What the product does |
|---|---|
| Asked about something outside the calendar | Say it only knows the calendar |
| Asked for a campaign the data lacks | Say it does not know. Never invent one |
| Asked to change something | Fill the form. A signed-in owner reviews and publishes |
| Model service unavailable | Hide the bot. The chips remain |

## Privacy and trust

| Case | What the product does |
|---|---|
| Coordinates | Never stored. Only the chosen area |
| Email addresses | Used only for alerts and verification. Deleted on unsubscribe |
| Drafts | Visible only to the owner and the administrator |
| Telemetry | Plain logged events without an outside service |

---

# Coverage check

Every line of the brief, the inventory, the whiteboard sketch and the competitor check, matched to where it is built.

Each item from the brief, the inventory, the sketch and the competitor check is mapped to where it is built, or marked as not planned. "Tab" means the tab in this doc.

## Baseline deliverables in the brief

| # | Brief item | Where built | Status |
|---|---|---|---|
| 1 | Common campaign record | Main tab (scope), Add and manage tab | Covered |
| 2 | Fill from HCM | Set up (S3), Add and manage (A2) | Covered, HCM access is an open question |
| 3 | Take campaigns from any partner | Add and manage (A3, A4, A8: CSV and form) | Covered |
| 4 | Per-district clash and combine check | Main tab (flow matrix), A5 and A6 | Covered |
| 5 | Calendar view and campaign pages | Just view (V3, V4, V5) | Covered |
| 6 | Calendar file (ICS) and feed | View in my calendar (M5), Emails (E2 to E7) | Covered |
| 7 | Email to the district officer on a clash or upcoming campaign | Emails (E3, E5), Set up (S6) | Covered |
| 8 | Notifications reach people who never log in | View in my calendar (M1, M2) | Covered |
| 9 | Telemetry events | Edge cases (privacy), main tab | Covered: campaign added or changed, clash flagged, clash acted on, file downloaded, subscription created, alert sent |
| 10 | Repo, README, seed data, open licence | Main tab | Covered. The licence choice is still the author's assumption |

## Stretch items in the brief

| Item | Decision | Where |
|---|---|---|
| Agent interface | Chatbot, stretch | Emails and chatbot tab |
| Following and tagging | Built | Add and manage, View in my calendar |
| Stale-data nudges | Built | E8 |
| Donor shared report | Built | Main tab (scope) |
| AI combine suggestions | Not planned. The chatbot may cover part of it | Not planned |
| SMS or WhatsApp | Not planned | Not planned |
| Coordination-meeting mode | Not planned | Not planned |
| Capacity load per district | Not planned | Not planned |

## Whiteboard sketch

| Item in the sketch | Where built |
|---|---|
| New campaign, add details | Add and manage (A1 to A4) |
| Public or private | Draft or published. Private campaigns were dropped |
| See other campaigns (Console, other org) | Just view, Add and manage (A5) |
| Chatbar (brand, date range, project type) | The chatbot plus filter chips (type, date range, source) |
| Event | Events on a campaign |
| Redirect to Console | Clash card, link to the campaign in HCM |
| Clubbing | Can combine and combine proposal |
| Notifications | Emails and View in my calendar |
| Import with boundary and format | Add and manage (A3, A8) and Set up (area list import) |

## Source inventory

| Item | Where handled |
|---|---|
| Sources C01 to C08 | Set up (S3): HCM first, one outside source, others later |
| Source cautions (licences, reuse terms) | Set up rule: a source stays off until terms are accepted |
| First outside source | WHO AFRO polio calendar suggested, reuse terms unchecked |
| Area lists (DHIS2, OCHA, geoBoundaries, GADM, GRID3) | Set up (S1). GADM stays out of an open repo |

## Competitor check

| Finding | What we do |
|---|---|
| Health Campaigns Intelligence Hub, WHO AFRO calendar, RBM and ESPEN, OCHA 3W, DHIS2, Teamup, HCM Console | None is a live cross-organisation district-level calendar with alerts. "Not found" is not proof of absence |
| Retrospective co-delivery tools | Ours is forward looking: it checks before campaigns happen |
| Calendar tools such as Teamup | We add the per-area check and alerts |

## Open items

| Item | Needed from |
|---|---|
| Engineering check: HCM sign-in and permission redirect, then its campaigns shown here | HCM team |
| HCM boundary and API access | HCM team |
| Engineering check: which HCM pages the clash card links to | HCM team. The "SMC plus vitamin A" claim is unverified |
| Where district officer emails come from | The country administrator |
| Which event types the check uses (delivery by default) | Product decision |
| Geocoder provider and terms | Product decision |
| Open licence | Author's assumption in the brief |
| "HCM must be in the flow" is our own choice | Open comment in the main tab |
