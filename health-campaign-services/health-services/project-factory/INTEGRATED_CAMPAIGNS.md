# Integrated campaigns

One campaign that delivers several tasks, where each boundary delivers its own subset. Opt in by adding
`additionalDetails.integratedCampaign`. Campaigns without it are handled exactly as before.

There are two ways to fill it: name existing campaigns and let project-factory merge them, or write it by hand.
Both end in the same configuration and the same per-boundary flow.

## Merging existing campaigns

Create (or save as draft) a campaign that names the others:

```jsonc
"CampaignDetails": {
  "tenantId": "…", "campaignName": "Polio and bed nets", "hierarchyType": "ADMIN", "action": "draft",
  "additionalDetails": {
    "integratedCampaign": {
      "sourceCampaigns": ["CMP-…-000675", "CMP-…-000674"],
      "tasks": [{ "code": "Bednet", "name": "Bed nets" }]   // optional: names shown to workers
    }
  }
}
```

Before validation project-factory fills in the rest:

- `deliveryRules`: one per source. A source that has none yet (a draft) gets its campaign type's MDMS rule.
- `boundaries`: every boundary any source selected. `includeAllChildren` stays where all its campaigns have it;
  where only some do, the children are listed, because they then get different tasks.
- `tasks`: one per source, `code` = campaign type, with the source's delivery dates and `campaignNumber`.
- `boundaryTasks`: each boundary gets the tasks of exactly the campaigns that selected it. An entry is written
  only where it differs from the parent's, so levels below inherit.
- `startDate` / `endDate`: the widest of the sources, unless given; then tasks are shortened to fit.
- `projectType`: the first per-person source's, unless given. `notes`: anything the merge had to decide.

The sources are only read. They stay as they are, and projects they already created are not removed, so
do not also run a source on its own. The merge runs again on every save (also when the console dropped
the block), so rules and boundaries always come from the sources and edits to them on the merged
campaign are replaced. Send `"integratedCampaign": null` to stop merging.

Refused with a 400: a tenant other than the signed-in user's; a source that is missing, cancelled, already
integrated, being changed by an unfinished child campaign, or without boundaries or
dates; two sources of the same type, or in different hierarchies without `villages`; a source that does not run between the
given dates; a rule that would have to be guessed.

Cancel or change a source only after the merged campaign is created: every save and retry reads the sources
again, so a cancelled one blocks it, and after a partial failure an edited one gives the remaining projects
newer rules than those already created.

A create still needs its own target file, a name, and a start date in the future: if a source has already
started, give a later `startDate`.

## Campaigns of different hierarchies

Two hierarchies can hold the same village under different codes. `villages` says which ones are the same:

```jsonc
"integratedCampaign": {
  "sourceCampaigns": ["CMP-…-POLIO", "CMP-…-NETS"],       // planned in ADMIN and in HEALTH
  "villages": [
    { "boundaryCode": "A01",                              // code in the merged campaign's hierarchy
      "similarVillage": [{ "hierarchyType": "HEALTH", "boundaryCode": "H01", "confidence": 1 }] },
    { "boundaryCode": "A02",
      "similarVillage": [{ "hierarchyType": "HEALTH", "boundaryCode": "H02", "confidence": 0.8854 }] }
  ]
}
```

The merged campaign uses the `hierarchyType` it is given, else the first source's. Before the merge, every
source in another hierarchy is moved to it: each place it selected is replaced by its similar village, under that
village's own parents. The rest is the ordinary merge, so A01 above gets both tasks. The source itself
is not changed.

- `confidence` is how far the two drawn shapes overlap (shared area divided by combined area): 1 for the same shape.
  A pair below 0.8 is merged like any other and recorded: each one a source was moved by adds a line to `notes`,
  for example `CMP-N: H03 (HEALTH) is merged into A03 on a match of 0.68, under 0.8`. Nothing is refused for its
  confidence, so read the notes before the campaign is created.
- A place a source covers fully (`includeAllChildren`) may be matched at its own level, for example ward to
  health area; otherwise its villages are looked up and each needs a match.
- Refused with a 400: a selected village without a match (it would silently lose its deliveries), a village
  matched twice, and a `boundaryCode` that is not in the merged campaign's hierarchy.
- `villages` is saved with the campaign, so later saves merge the same way.

The list does not have to be written by hand: the `villages` in the answer of boundary-crosswalk's `POST /match`
has this format. That service compares shapes, so it needs boundaries with polygons.

## Writing it by hand

```jsonc
"CampaignDetails": {
  "projectType": "MR-DN",              // still one valid type: picks target config and app config
  "startDate": 1767225600000, "endDate": 1769817600000,
  "deliveryRules": [                   // how each task is delivered, one entry per task
    { "id": "…", "code": "MR-DN",     "beneficiaryType": "INDIVIDUAL", "resources": [], "cycles": [] },
    { "id": "…", "code": "POLIO",     "beneficiaryType": "INDIVIDUAL", "resources": [], "cycles": [] }
  ],
  "additionalDetails": {
    "integratedCampaign": {
      "tasks": [                       // the superset
        { "code": "MALARIA", "name": "Malaria", "projectType": "MR-DN" },
        { "code": "POLIO",   "name": "Polio",   "projectType": "POLIO", "startDate": 0, "endDate": 0 }
      ],
      "boundaryTasks": [               // the subset per boundary
        { "boundaryCode": "A", "tasks": [{ "code": "MALARIA" }, { "code": "POLIO" }] },
        { "boundaryCode": "B", "tasks": [{ "code": "POLIO", "startDate": 0, "endDate": 0 }] }
      ]
    }
  }
}
```

`tasks[].projectType` is the `code` of a `deliveryRules` entry. Dates are optional epoch milliseconds
(the zeros stand for real values): boundary dates win over task dates, which win over campaign dates.

## Rules

- A boundary uses its own entry, else its nearest configured parent's. Levels above get everything below them.
- Rejected on create: a boundary task that is not in `tasks`, a task without a delivery rule, dates
  outside the campaign, duplicates, a rule that gives nothing, several rounds without their own dates, a
  `beneficiaryType` other than `INDIVIDUAL` or `HOUSEHOLD`, and a condition the field app cannot read.
- The campaign fails while creating projects if a lowest-level boundary has no task, or an entry names a
  boundary outside the campaign. These need the boundary tree, so the create call cannot check them.

## Result

- `project.additionalDetails.interventions`: what the field app delivers there, in its format:
  `[{ code, name, beneficiaryType, startDate, endDate, campaignNumber?, doseCriteria }]`.
  - Conditions are rewritten in the app's grammar (`3<=ageandage<=11` becomes `3<=age and age<=11`).
  - "One per N members, at most M" becomes `perMembers` plus a criterion for the maximum.
  - The app delivers an intervention once, so a rule with several rounds becomes one intervention per round
    (`MR-DN-C1`, `MR-DN-C2`, …).
- `project.additionalDetails.integratedTasks`: the same tasks with their full rule.
- `project.additionalDetails.projectType` and `projectTypeId`: the boundary's first per-person task, else its
  first task. A project has one `beneficiaryType`, and the app saves household tasks on the head's enrolment.
- Product variants are mapped only to boundaries that deliver them.
- A rule with one cycle gets the task's dates on that cycle.

Code: `service/integratedCampaignService.ts` (loads the sources), `utils/campaignMergeUtils.ts` (merge),
`utils/similarVillageUtils.ts` (moving a source to another hierarchy),
`utils/integratedCampaignUtils.ts` (tasks per boundary), `utils/interventionUtils.ts` (field app format),
`config/models/integratedCampaign.ts`.

## Not covered

- The campaign console has no screen for this. It rebuilds `additionalDetails` on save, so a hand-written
  configuration is lost there; a merged one is built again.
- Only the first dose of a round reaches the field app. Follow-up doses (SMC days 2 and 3) are not delivered.
- A child campaign (`parentId`) is not merged.
- Changing `boundaryTasks` after projects exist does not update those projects or their product mappings.
- Targets come from the campaign's one target config, not per task.
- When health-project moves dates down to child projects it does not change `integratedTasks` dates.
