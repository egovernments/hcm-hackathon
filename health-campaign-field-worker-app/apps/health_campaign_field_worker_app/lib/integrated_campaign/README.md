# Integrated campaign (use case 07)

One campaign (one project) carries several interventions, for example Polio,
SMC, Bed nets and Vitamin A. Each village decides, per intervention, whether
it is **not active**, **register only** or **register and deliver**. The field
worker makes one visit per family and sees one list: what to give today, and
what is registered but waiting for a later date.

Everything is decided on the phone from settings downloaded once, at project
selection. No network is needed in the field.

## What changes on the server

No service code changes. One block is added to the existing project record,
under `additionalDetails.integratedCampaign`. The project service stores
`additionalDetails` as free JSON, so the block is saved and returned as is.

To add it: search the project (`POST /project/v1/_search`), add the block to
`additionalDetails` of the returned project, and send the project back with
`POST /project/v1/_update` (`{"RequestInfo": {...}, "Projects": [project]}`).
Do this on the project the field workers select. This step was not run against
a live server here.

## The settings block

```json
{
  "version": 1,
  "interventions": [
    {
      "code": "POLIO", "name": "Polio", "target": "INDIVIDUAL",
      "doseCriteria": [
        { "condition": "age<60",
          "ProductVariants": [ { "productVariantId": "<id>", "name": "OPV", "quantity": 1 } ] }
      ]
    },
    {
      "code": "SMC", "name": "SMC", "target": "INDIVIDUAL",
      "doseCriteria": [
        { "condition": "3<=age<12",
          "ProductVariants": [ { "productVariantId": "<id>", "name": "SPAQ 75mg", "quantity": 1 } ] },
        { "condition": "12<=age<60",
          "ProductVariants": [ { "productVariantId": "<id>", "name": "SPAQ 150mg", "quantity": 1 } ] }
      ]
    },
    {
      "code": "BEDNET", "name": "Bed nets", "target": "HOUSEHOLD",
      "doseCriteria": [
        { "condition": "memberCount>=1", "perMembers": 2,
          "ProductVariants": [ { "productVariantId": "<id>", "name": "Net", "quantity": 1 } ] }
      ]
    }
  ],
  "defaults": {
    "POLIO": { "mode": "REGISTER_AND_DELIVER" }
  },
  "villages": {
    "RAMPUR": {
      "SMC":    { "mode": "REGISTER_ONLY", "deliverFrom": "2027-01-22" },
      "BEDNET": { "mode": "REGISTER_AND_DELIVER" }
    },
    "DEVGAON": {
      "POLIO":  { "mode": "NOT_ACTIVE" },
      "BEDNET": { "mode": "REGISTER_AND_DELIVER" }
    }
  }
}
```

| Field | Meaning |
|---|---|
| `target` | `INDIVIDUAL`: one delivery per eligible person. `HOUSEHOLD`: one per family. |
| `condition` | Who is eligible. Values: `age` / `ageInMonths` (months), `ageInYears`, `memberCount`, `gender`, `isHead`. Operators: `< <= > >= == !=`, ranges like `3<=age<60`, `&&`, `\|\|`, brackets. The first matching entry of `doseCriteria` is used. |
| `perMembers` | Household only: quantity is multiplied by members ÷ this number, rounded up (5 members, `perMembers` 2 → 3). |
| `productVariantId` | A real product variant id of the project. It is saved on the delivery record. |
| `rounds` (optional, per intervention) | `[{ "id": 1, "startDate": "2026-12-01", "endDate": "2026-12-31" }]`. A delivery is counted once per round. Without rounds there is one round. |
| `villages` | Keyed by boundary code. A code of a higher area (district) applies to every village below it unless the village has its own entry. |
| `defaults` | Used where `villages` says nothing. An intervention mentioned in neither place is not active. |
| `mode` | `NOT_ACTIVE`, `REGISTER_ONLY`, `REGISTER_AND_DELIVER`. |
| `deliverFrom` | Date (`YYYY-MM-DD` or epoch millis). With `REGISTER_ONLY`, delivery opens by itself on that date. With `REGISTER_AND_DELIVER`, delivery waits until that date. Read from the phone's clock. |

A wrong entry is skipped and logged; the rest of the block still works.

## What the app does

1. **Project selection (online).** The project is read again as raw JSON and
   the block is stored on the device, per project. If the server cannot be
   reached, the copy already on the device stays. If the project no longer has
   the block, the stored copy is removed.
2. **Home screen.** An "Integrated Visit" tile appears when the selected
   project has the block and the user may register beneficiaries.
3. **Village screen.** Shows each intervention active in the village and how
   it runs, counts (delivered / due / waiting), and the registered families
   with search and a "due now" filter. "Register a new family" opens the
   app's normal registration form.
4. **Family screen.** One card per member and one for the household. A
   Deliver button appears only where delivery is open today. Register-only
   lines show the opening date and have no button. "Deliver all due" records
   every open line in one step.
5. **Saving.** Each delivery is one ordinary Task with its resources, synced
   by the existing sync. It is tagged in `additionalFields` with
   `interventionCode`, `interventionName`, `interventionRound`,
   `integratedSubjectId` and `integratedSubjectType`, so reports can split
   deliveries by intervention. Register-only creates no Task: the existing
   enrolment (project beneficiary) is the registration.

## Files

| File | Role |
|---|---|
| `integrated_config.dart` | Reads the block. |
| `condition_evaluator.dart` | Evaluates eligibility conditions. |
| `visit_planner.dart` | Works out the lines of a family and village counts. |
| `integrated_data.dart` | Reads and writes the device database. |
| `integrated_service.dart` | Loads families, enrols, records deliveries. |
| `integrated_config_store.dart` | Downloads and stores the block. |
| `integrated_entry.dart` | Opens the screens from the home tile. |
| `pages/` | Village and family screens. |

Existing files touched: `blocs/project/project.dart` (download at project
selection), `pages/home.dart` (tile; registration launch moved into
`_openRegistration`), `widgets/home/home_item_card.dart` (`translateLabel`).

Tests: `flutter test test/integrated_campaign` (needs Flutter 3.22.2 and the
local packages linked with `melos bootstrap` or a `pubspec_overrides.yaml`).

## Known limits

- Stock is not checked or reduced by these deliveries.
- One delivery per person (or family) per intervention per round.
- Screen text is English until the `INTEGRATED_*` codes in
  `integrated_strings.dart` are added to the localization service.
- Eligibility by age needs the date of birth; without it the line says which
  detail is missing instead of guessing.
- Not yet run on a phone against a live server.
