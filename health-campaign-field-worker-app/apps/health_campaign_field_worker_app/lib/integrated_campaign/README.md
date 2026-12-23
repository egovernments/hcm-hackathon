# Integrated campaign (use case 07)

One campaign carries several interventions, for example Polio, SMC, Bed nets
and Vitamin A. Each boundary has its own project, and that project lists the
interventions that run there, each with the dates its delivery is open. The
field worker makes one visit per family and sees one list: what to give
today, and what is registered but starts later.

Everything is decided on the phone from the list downloaded once, at project
selection. No network is needed in the field.

## What changes on the server

project-factory writes the list when it creates the projects of an integrated
campaign; see `INTEGRATED_CAMPAIGNS.md` in that service. One list is added to the existing project record,
under `additionalDetails.interventions`, next to the existing `projectType`.
The project service stores `additionalDetails` as free JSON, so the list is
saved and returned as is.

To add it to a project by hand: search the project (`POST /project/v1/_search`), add the list to
`additionalDetails` of the returned project, and send the project back with
`POST /project/v1/_update` (`{"RequestInfo": {...}, "Projects": [project]}`).
Do this on each boundary's project. This step was not run against a live
server here.

The worker must be assigned to the boundary's own project (for example the
village project). A worker assigned to a higher project and choosing villages
inside it gets that project's one list for every village.

## The list

It uses the names the existing cycles use (`beneficiaryType`, `startDate`,
`endDate`, `doseCriteria`, `ProductVariants`).

```json
"additionalDetails": {
  "hierarchyType": "...",
  "projectType": { "...": "unchanged" },
  "interventions": [
    {
      "code": "POLIO", "name": "Polio", "beneficiaryType": "INDIVIDUAL",
      "startDate": 1766341800000, "endDate": 1774981799000,
      "doseCriteria": [
        { "condition": "age<60",
          "ProductVariants": [ { "productVariantId": "<id>", "name": "OPV", "quantity": 1 } ] }
      ]
    },
    {
      "code": "SMC", "name": "SMC", "beneficiaryType": "INDIVIDUAL",
      "startDate": 1769020200000, "endDate": 1774981799000,
      "doseCriteria": [
        { "condition": "3<=age<12",
          "ProductVariants": [ { "productVariantId": "<id>", "name": "SPAQ 75mg", "quantity": 1 } ] },
        { "condition": "12<=age<60",
          "ProductVariants": [ { "productVariantId": "<id>", "name": "SPAQ 150mg", "quantity": 1 } ] }
      ]
    },
    {
      "code": "BEDNET", "name": "Bed nets", "beneficiaryType": "HOUSEHOLD",
      "startDate": 1770229800000, "endDate": 1774981799000,
      "doseCriteria": [
        { "condition": "memberCount>=1", "perMembers": 2,
          "ProductVariants": [ { "productVariantId": "<id>", "name": "Net", "quantity": 1 } ] }
      ]
    }
  ]
}
```

| Field | Meaning |
|---|---|
| In the list | The intervention is registered for in this boundary. Not in the list: it does not exist here. |
| `startDate`, `endDate` | Delivery is open from the start date to the end date, read from the phone's clock. Epoch milliseconds, or `YYYY-MM-DD` (an end date given this way runs to the end of that day). Before the start: registered, no Deliver button. After the end: closed. Either may be left out. |
| `beneficiaryType` | `INDIVIDUAL`: one delivery per eligible person. `HOUSEHOLD`: one per family. |
| `condition` | Who is eligible. Values: `age` / `ageInMonths` (months), `ageInYears`, `memberCount`, `gender`, `isHead`. Operators: `< <= > >= == !=`, ranges like `3<=age<60`, `&&`, `\|\|`, brackets. The first matching entry of `doseCriteria` is used; an entry that cannot be decided stops the search. |
| Extra registration answers | Any additional field saved on the individual at registration can be used by name, for example `gender=='FEMALE' && isPregnant==true`. If the answer is missing the line says so instead of guessing. |
| `perMembers` | Household only: quantity is multiplied by members ÷ this number, rounded up (5 members, `perMembers` 2 → 3). |
| `productVariantId` | A real product variant id of the project. It is saved on the delivery record. |

A wrong entry is skipped and logged; the rest of the list still works. An
entry with an unreadable date is skipped, so a typo never opens delivery. A
condition that cannot be read makes nobody eligible, and is logged.

## What the app does

1. **Project selection (online).** The project is read again as raw JSON and
   the list is stored on the device, per project. If the server cannot be
   reached, the copy already on the device stays. If the project no longer has
   the list, the stored copy is removed.
2. **Home screen.** An "Integrated Visit" tile appears when the selected
   project has the list and the user may register beneficiaries.
3. **Village screen.** Shows each intervention of the project with its dates
   (live, starts later, or closed), counts, and the registered families
   with search and a "due now" filter. "Register a new family" opens the
   app's normal registration form.
4. **Family screen.** One card per member and one for the household. A
   Deliver button appears only between the start and end dates. Lines that
   have not started show the start date; lines past the end date show
   "closed". Neither has a button. "Deliver all due" records
   every open line in one step.
5. **Saving.** Each delivery is one ordinary Task with its resources, synced
   by the existing sync. It is tagged in `additionalFields` with
   `interventionCode`, `interventionName`, `interventionRound`,
   `integratedSubjectId` and `integratedSubjectType`, so reports can split
   deliveries by intervention. Registering creates no Task: the existing
   enrolment (project beneficiary) is the registration.

## Files

| File | Role |
|---|---|
| `integrated_config.dart` | Reads the list. |
| `condition_evaluator.dart` | Evaluates eligibility conditions. |
| `visit_planner.dart` | Works out the lines of a family and village counts. |
| `integrated_data.dart` | Reads and writes the device database. |
| `integrated_service.dart` | Loads families, enrols, records deliveries. |
| `integrated_config_store.dart` | Downloads and stores the list. |
| `integrated_entry.dart` | Opens the screens from the home tile. |
| `pages/` | Village and family screens. |

Existing files touched: `blocs/project/project.dart` (download at project
selection), `pages/home.dart` (tile; registration launch moved into
`_openRegistration`), `widgets/home/home_item_card.dart` (`translateLabel`).

Tests: `flutter test test/integrated_campaign` (needs Flutter 3.22.2 and the
local packages linked with `melos bootstrap` or a `pubspec_overrides.yaml`).

## Preview and demo videos

`demo/demo_main.dart` is a stand-alone preview with sample data (no login, no
server). It has its own small registration form that stands in for the app's
real one. `test/integrated_campaign/record_videos.sh` drives that preview and
writes three videos to `test/integrated_campaign/recording/`, one per
village: register, deliver what has started, move the date, deliver what
starts next, and the cases where dates overlap.

## Known limits

- Stock is not checked or reduced by these deliveries.
- One delivery per person (or family) per intervention. Repeated rounds of
  the same intervention are not supported; project-factory writes each round
  as an intervention of its own (`SMC-C1`, `SMC-C2`).
- Deliver on this screen, not in the normal registration flow. A delivery
  made there counts here when its product and date fit an intervention. The
  other way round the normal flow looks only at status, cycle and dose, so
  it can show a person as done after any delivery made here.
- In a project that enrols people, a family's delivery is saved on the head's
  enrolment. If the head is removed from the family it shows as due again.
- Deliveries differ per boundary only when workers select the boundary's own
  project.
- Screen text is English until the `INTEGRATED_*` codes in
  `integrated_strings.dart` are added to the localization service. Error
  messages have no codes yet.
- Eligibility by age needs the date of birth; without it the line says which
  detail is missing instead of guessing.
- Not yet run on a phone against a live server.
