# Use cases: who needs what, and why

Each story links a feature to the need behind it, so anyone can see why it exists.

- **Status:** Built, Partly built, Proposed (not built, not yet agreed) or Not planned.
- **Based on:** where the need comes from. "Brief" is hackathon use case 01 unless another is named.
- **Evidence:** *Source* means the page was read. *Our view* means we inferred it. The feature itself is always our design, not something the source prescribes.

No real partner has tested these stories yet.

## Summary

| # | Who | Feature | Status |
|---|---|---|---|
| 1 | Programme manager | All campaigns in one calendar | Built |
| 2 | Partner planner | Check dates before saving | Built |
| 3 | District officer | Alerts without a login | Built |
| 4 | District officer | Told when a campaign moves or is cancelled | Built |
| 5 | Coordinator | Meeting agenda | Built |
| 6 | Everyone | "Still correct" and stale-plan reminders | Built |
| 7 | Programme manager | District load | Built |
| 8 | Coordinator, partners | Joint round: link campaigns, do not merge them | Built |
| 9 | Programme director | Decision follow-through: owner and due date | Proposed |
| 10 | Administrator | Approve organisations, appoint coordinators | Proposed |
| 11 | Coordinator | Coordinator limited to chosen districts | Proposed |
| 12 | Donor, operations head | Date-change history with a reason | Proposed |
| 13 | Operations head | Light readiness check | Proposed |
| 14 | Programme director | Periods to avoid | Proposed |
| 15 | Partner planner | Reserved campaigns: dates shown, details hidden | Proposed |
| 16 | Coordinator | Mark a duplicate | Proposed |
| 17 | Donor | Funder and funding status | Proposed |
| 18 | District officer | Follow several districts at once | Proposed |
| 19 | District officer, field supervisor | Phone messages | Proposed |
| 20 | Partner, administrator | Replace a lost access code | Proposed |
| 21 | Partner planner | Import the plan I already have: email, Excel, Word or PDF | Built |
| 22 | Health facility in-charge | Printable district notice | Proposed |
| 23 | Administrator | Weekly clean-up list | Proposed |
| 24 | Partner planner | Microplan link | Built |
| 25 | Partner planner | Create a draft in HCM from the calendar | Built |
| 26 | District officer, partner planner | Ask the calendar in plain words | Built |
| 27 | Coordinator | See people affected, shared workers and stores, from HCM | Built |
| 28 | Partner planner | Hear that a campaign before mine may run late | Built |
| 29 | Partner planner | Confirm or change my dates from the reminder email | Built |
| 30 | District officer | Say that dates will not work here | Built |
| 31 | Coordinator | Get the fewest date changes that settle a month's clashes | Built |
| 32 | District officer | See when a district gets no time to recover | Built |
| 33 | Anyone | Share an overlap on WhatsApp | Built |
| 34 | Coordinator | Tell the right workers in the area | Partly built |
| 35 | Health worker, surveillance officer | Report something unusual in my area | Proposed |
| 36 | Health worker | Told when a campaign is launched in my area | Proposed |

## Built

### 1. All campaigns in one calendar
**Story:** As a programme manager, I want every planned campaign in one view, so that I do not have to chase spreadsheets and emails.
**Based on:** Brief: campaign plans sit in separate systems, so no one has a shared view.
**Feature:** HCM campaigns arrive automatically; partners add theirs by form or from a plan they already have.

### 2. Check dates before saving
**Story:** As a partner planner, I want to know about overlaps while I choose dates, so that I can move or join before anything is booked.
**Based on:** Brief: partners will take part only if the calendar is useful to them straight away. Source: ServiceNow can check for conflicts when planned dates are entered or changed ([docs](https://www.servicenow.com/docs/r/it-service-management/change-management/c_ConflictDetection.html)).
**Feature:** Live check in the form, with "Avoid overlaps" and "Join these dates".

### 3. Alerts without a login
**Story:** As a district officer who never logs in, I want to hear what is coming to my district, so that I can plan staff.
**Based on:** Brief: a district officer who never logs in hears about an overlap through their own calendar or inbox.
**Feature:** Follow a district by email or calendar feed. The feed is not yet tested in Google Calendar or Outlook.

### 4. Told when a campaign moves or is cancelled
**Story:** As a district officer who has booked staff, I want to know when a campaign changes, so that they are not sent out for nothing.
**Based on:** Our view, from walking through the app as each user.
**Feature:** Followers who were emailed about a campaign are told if it moves, is cancelled or leaves the district.

### 5. Meeting agenda
**Story:** As a coordinator, I want a ready agenda, so that the meeting is spent deciding rather than collecting updates.
**Based on:** Brief: one shared schedule to run coordination meetings from. Source: India's immunisation drive uses a monthly District Task Force chaired by the District Magistrate ([guidelines, section 8.1](https://nhm.gov.in/New_Updates_2018/NHM_Components/Immunization/Guildelines_for_immunization/Mission_Indradhanush_Guidelines.pdf)).
**Feature:** Meeting page with decide now, decide next and already decided; prints or saves as PDF. An agreed date change stays on the agenda until the dates really change. Coordinators with a contact email also get a weekly list of open overlaps.

### 6. "Still correct" and stale-plan reminders
**Story:** As anyone reading the calendar, I want to know the dates were checked recently, so that I can trust them.
**Based on:** Brief: nudges to keep data current. Source: the UN's Humanitarian Data Exchange marks data fresh, due, overdue or delinquent and emails the owner ([docs](https://hdx-data-freshness.readthedocs.io/en/latest/)).
**Feature:** One click confirms the dates. Owners with a contact email are reminded about plans that start within 30 days and have not been touched for 14.

### 7. District load
**Story:** As a programme manager, I want to see where campaigns pile up, so that routine care does not suffer.
**Based on:** Brief: Cameroon's Far North hosted nine campaigns in one year; during its intensive campaigns antenatal care fell about 70%.
**Feature:** Campaigns per district per week, with three or more marked. It counts campaigns, not staff or vehicles.

### 8. Joint round: link campaigns, do not merge them
**Story:** As two organisations working in the same district, we want to plan one round together, so that households get one visit, while each of us keeps our own campaign and results.
**Based on:**
- Brief, use case 07: merging campaigns is hard to undo, and each loses its own coverage reporting. Campaigns may run together in one area and apart in another.
- Source: full integration delivers services at the same point; partial integration shares parts such as planning or logistics ([BMJ Global Health](https://gh.bmj.com/content/7/12/e010321.long)).
- Source: a draft design for England's roadworks system names a lead and lets each party say whether others can join ([design notes](https://department-for-transport-streetmanager.github.io/street-manager-docs/api-documentation/versions-and-changes/upcoming-epics/clash-and-collaboration-management)).

**Feature:** Choose the districts, what is shared, joint dates, a lead and a reply date. The other side accepts or declines; a coordinator answers for HCM campaigns. More campaigns can join and any side can leave. If a campaign changes later, including in HCM, the others are asked to look again.
**Limit:** do not promise savings. Tanzania's joint campaign cost US$7.19m against US$6.04m separately, partly because services were added ([study](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC5014249/)).

### 21. Import the plan I already have
**Story:** As a partner planner, I want to hand over the plan I already keep, so that I see my campaigns and their clashes before I do any work.
**Based on:** The brief's hypothesis: partners take part only if it is useful to them straight away. Source: WHO Health Cluster guidance says to collect only what is essential, and that partner reporting tools are generally Excel or Google Sheets ([guidance](https://healthcluster.who.int/docs/librariesprovider16/meeting-reports/3w-4w-tool4747fa5e-256a-4ae5-89eb-37960d278ae4.pdf)).
**Feature:** Paste an email, or choose an Excel, Word, PDF or CSV file. Claude lists the campaigns in it, the partner corrects them and sees overlaps, and joins only to publish. Sending the plan again moves campaigns instead of copying them. Files in our template need no AI.

### 24. Microplan link
**Story:** As a partner planner, I want to point my joint round partners to our microplan, so that they can plan with it without another copy being made.
**Based on:** Our view: partners keep microplans in their own tools, and the brief asks for a tool-neutral calendar.
**Feature:** An optional link, also in the import. Shown only to the owner, coordinators and joint round partners who accepted.

### 25. Create a draft in HCM from the calendar
**Story:** As a partner who decides to run a campaign in HCM, I want to start from what I already entered, so that I do not type it twice.
**Based on:** Our view, not yet checked with users.
**Feature:** The owner asks, and a coordinator creates the draft or declines with a reason. HCM gets the name, type, dates and districts; setup and the microplan are finished there. The calendar keeps one campaign, which then follows HCM. If the draft is removed, the owner's entry comes back.

### 26. Ask the calendar in plain words
**Story:** As a district officer, I want to type "is 1 to 3 February free in Bellary?" and get an answer, so that I do not have to learn the filters.
**Based on:** Our view. The brief asks for a calendar anyone can use; it does not ask for a chat.
**Feature:** Claude reads the question and fills in a form. Our own rules answer it, so an answer can only name campaigns that are in the calendar. For an unusual question that no rule covers, Claude writes a search, the server runs it on a copy without private data, and the answer is marked to be checked. It also counts, for example the busiest districts or the clashes of each organisation, and says when it could not use part of a question. A question may need several steps, such as "when is the busiest district free next?", and the answer shows them. It suggests the next question, remembers the conversation in that browser tab, and declines other subjects. It can also add a campaign: it asks for what is missing, warns about overlaps, and shows a summary that a person confirms with a button. It never changes or cancels one.

### 34. Tell the right workers in the area
**Story:** As a coordinator, I want to tell the workers in the area who were assigned to the same or similar work before, so that a medicine campaign does not call first on people who only handed out bednets.
**Based on:** The gap today: HCM assigns workers to a campaign, and only people who follow a district hear about it from the calendar. HCM keeps each past assignment as project staff. When a worker is created there, only their role is stored as a skill, so past work says more.
**Feature:** For HCM campaigns only, **Who to tell** puts workers from the same type of campaign first, then the same kind of work, then everyone else in the area, with a reason for each. For a new campaign type, Claude works out the kind of work from the type alone, and the coordinator checks who is listed. Workers in other districts are listed with their distance, within a limit the person can change. A person checks the list. Partners never see it. Partly built: it uses sample workers and past campaigns, and sends the message only to a worker who has an email address. Still needed: reading employees and project staff from HCM, translating their boundary to a calendar district, attendance to show who took part, text or voice messages, and a way to opt out.

## Proposed

### 9. Decision follow-through
**Story:** As a programme director, I want each decision to have an owner and a due date, so that I can see whether it happened.
**Based on:** Source: WHO's Africa guidelines on immunisation coordination committees say minutes sometimes omit who is responsible and by when, and recommend reviewing past actions at every meeting ([guidelines](https://www.nitag-resource.org/sites/default/files/2024-02/9789290234708-eng.pdf)).
**Feature:** Owner, due date and done/not done on a decision. Open items come first on the next agenda.

### 10. Approve organisations and appoint coordinators
**Story:** As the administrator, I want to approve new organisations, so that nobody can pose as a ministry or another partner.
**Based on:** The gap today: anyone can join under any unused name, and coordinators can only be created by the setup script. Source: the Humanitarian Data Exchange vets every organisation ([docs](https://docs.humdata.org/publish/publish-data/organizations-on-hdx)).
**Feature:** New organisations show as "Unverified" until approved. The administrator can approve, suspend, replace a lost access code and appoint coordinators. Each action is recorded.

### 11. Coordinator limited to chosen districts
**Story:** As a state coordinator, I want to settle overlaps in my own area only, so that authority matches the real structure.
**Based on:** Source: DHIS2 keeps what a person can do separate from where they can do it ([docs](https://docs.dhis2.org/en/use/user-guides/dhis-core-version-240/configuring-the-system/users-roles-and-groups.html)).
**Feature:** A district list on each coordinator.

### 12. Date-change history with a reason
**Story:** As a donor or operations head, I want to see which campaigns slipped and why, so that I can help early.
**Based on:** Source: funding delays pushed back Cameroon's measles campaign by eight months ([news report](https://www.malaysiakini.com/world/640891)).
**Feature:** Original and current dates, with a short reason such as funding, supply, security, season or another campaign.

### 13. Light readiness check
**Story:** As an operations head, I want to see which districts are not ready, so that I can fix gaps or delay in time.
**Based on:** Source: India's measles-rubella campaign scored districts 4–6 weeks and 1–2 weeks before launch, and on-track districts rose from 0 to 19 of 24 ([CDC](https://www.cdc.gov/mmwr/volumes/67/wr/mm6726a3.htm)).
**Feature:** On track, needs work or not ready, for a few items such as funds, supplies and training. A long questionnaire would put partners off.

### 14. Periods to avoid
**Story:** As a programme director, I want planners warned about rains, holidays and elections, so that they do not pick dates that cannot work.
**Based on:** Source: a bednet campaign toolkit says heavy rain can hinder access, and holidays and cultural events can reduce attendance ([toolkit](https://thecompassforsbc.org/wp-content/uploads/20.20LLIN20Tool20Kit20AMP.pdf)).
**Feature:** Coordinators mark periods by district. Planners see a warning, not a block.

### 15. Reserved campaigns
**Story:** As a partner with an unannounced campaign, I want to reserve the dates without giving details, so that others can still avoid a clash.
**Based on:** Brief: permission-controlled sharing. Source: Google Calendar can share free/busy only ([help](https://support.google.com/calendar/answer/37082?hl=en)).
**Feature:** Others see district, dates and "Reserved". With few partners, even that may reveal who it is.

### 16. Mark a duplicate
**Story:** As a coordinator, I want to mark a campaign entered both in HCM and by a partner, so that it is not counted twice.
**Based on:** Our view: two entry routes make this likely. We have not measured how often it happens.
**Feature:** Hide one copy and link it to the other. Nothing is deleted.

### 17. Funder and funding status
**Story:** As a donor, I want to see where funders overlap or leave gaps, so that money goes where it is needed.
**Based on:** Source: the Health Campaign Effectiveness Coalition recommends sharing funding information, with each country deciding who can see it ([strategy](https://espen.afro.who.int/sites/default/files/content/document/Collaborative%20Action%20Strategy%20for%20HCE_Final_0.pdf)).
**Feature:** Funder name and planned, confirmed or released. No amounts. Needs stories 10 and 15 first, because it needs access control.

### 18. Follow several districts at once
**Story:** As an officer covering several districts, I want one alert for all of them, so that I do not sign up and read emails three times.
**Based on:** The gap today: each district needs its own sign-up. Source: WHO's measles campaign timeline puts district planning workshops four months ahead, so officers need early notice ([guide](https://afro.who.int/sites/default/files/2018-03/block%205%20module%2013%20-%20web.pdf)).
**Feature:** Tick several districts, confirm once, get one email grouped by district.

### 19. Phone messages
**Story:** As a field supervisor, I want campaign news on my phone, so that I can pass it to my team in the groups we already use.
**Based on:** Brief: SMS or WhatsApp channels. Source: community health workers in Kenya used WhatsApp groups to share event dates and places ([study](https://pmc.ncbi.nlm.nih.gov/articles/PMC4982254)). That project supplied the phones, so it does not show ordinary access.
**Feature:** Telegram first, because messaging is free and we found no approval step ([docs](https://core.telegram.org/bots/faq)). WhatsApp for real use: it needs approved templates ([docs](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview.md)) and is charged per message.

### 20. Replace a lost access code
**Story:** As a partner manager, I want a new code when ours is lost or someone leaves, so that only current staff can edit our campaigns.
**Based on:** The gap today: a lost code cannot be recovered. Source: NIST control AC-2 asks for shared credentials to be changed when someone leaves the group ([copy of the control](https://csf.tools/reference/nist-sp-800-53/r5/ac/ac-2/)).
**Feature:** A one-time link to the organisation's confirmed contact email. It creates a new code and cancels the old one.

### 22. Printable district notice
**Story:** As a facility in-charge, I want one page showing what is coming and when, so that I can protect routine services.
**Based on:** Source: in Mali, campaigns interrupted routine vaccination in 67% of 18 surveyed facilities ([study summary](https://pmc.ncbi.nlm.nih.gov/articles/PMC4168598)).
**Feature:** A one-page notice per district with dates and organisations, for facilities with poor internet.

### 23. Weekly clean-up list
**Story:** As the administrator, I want one list of what needs fixing, so that the calendar stays trustworthy.
**Based on:** Source: the same WHO Health Cluster guidance describes merging entries, querying errors and continuous follow-up as part of the job.
**Feature:** Stale plans, campaigns with no district, emails that failed and likely duplicates.

### 35. Report something unusual in my area
**Story:** As a surveillance officer, I want early word from workers in the field, so that I can check a possible problem sooner.
**Based on:** Our view. We found no disease surveillance feature in the HCM code here. HCM does record side effects and referrals, but for people in a campaign.
**Feature:** A message to workers (story 34) carries a link: what was seen, where, when and roughly how many. No patient names. Counts per district appear next to the campaigns. It is a signal for a person to check, not a diagnosis, and a health authority must own the follow-up. Needs story 34 first.

### 36. Told when a campaign is launched in my area
**Story:** As a health worker, I want to know when a campaign starts where I work, so that I can prepare and answer questions, even if I am not assigned to it.
**Based on:** The gap today: HCM assigns workers to a campaign, and only people who follow a district hear about it from the calendar.
**Feature:** When HCM shows a campaign as launched, the workers registered in its districts get one message. It must include workers registered at a lower level, such as a village. Email is optional in HCM's employee records, so text messages may be needed too. Limited by role, with a way to opt out. Needs story 34 with real workers first.

## Who can do what (proposed)

| Action | Viewer, no login | Organisation | Coordinator | Administrator |
|---|---|---|---|---|
| See campaigns | Yes | Yes | Yes | Yes |
| Add and edit campaigns | No | Own | Own | No |
| Decide an overlap | No | Own | In its districts | No |
| Answer a joint round | No | Own | For HCM campaigns | No |
| Approve organisations, appoint coordinators | No | No | No | Yes |

A chief operating officer, product head or donor is a viewer or belongs to an organisation. They need different views, not different rights.

## Not planned

| Idea | Why not |
|---|---|
| Merging campaigns into one record | See story 8 |
| Custom roles and permission screens | Four fixed levels cover the needs found so far |
| Automatic date changes | Organisations own their dates, and HCM campaigns are changed in HCM |
| Chat between organisations | Partners already use email and phone; only the outcome belongs here |
| Household tasks and worker assignment | This is use case 07 |
| Tags | The brief lists them, but we found no evidence that users need them. Low priority |
| Savings calculator | The evidence on cost is mixed |
