# Master data

The calendar's shared reference data, in one place for the website and the services.

- One JSON file per list, shaped as DIGIT MDMS: `{ "moduleName": "campaign-calendar", "<List>": [ ... ] }`.
- Each list has a JSON Schema in `schemas/` (draft-07, with MDMS's `x-unique: ["code"]`).
- Every record has a unique `code`: the services store and send codes. Its `name` is for people. Where the website shows a record, `labelKey` is the text it translates.

| File | What it holds | Read by the website |
|---|---|---|
| DiseaseGroups.json | Disease groups (backend `DiseaseGroup`), colours and icons | yes |
| CampaignTypes.json | Campaign types, their aliases and disease group (backend `calendar_campaign_type`) | yes |
| Platforms.json | Where a campaign is run, and the `sourceSystem` values that mean each one | yes |
| CampaignStatuses.json | Backend `CampaignStatus`; `showOnPublicCalendar` | yes |
| Countries.json | Countries (ISO alpha-3 code), names and other names | yes (aliases) |
| Stages.json | Backend `Stage` | yes (Add Campaign) |
| OrganisationTypes.json | Backend `OrganisationType` | yes (first sign-in, My Profile) |
| PartnerUses.json | Backend `PartnerUse` | yes (first sign-in, My Profile) |
| Languages.json | Languages a partner can choose; `name` is the language's own name. Only English is active: turn a language on once the website has its messages | yes (first sign-in, My Profile) |
| ClashDefaults.json | Clash check defaults: boundary level, days | not yet |

The website imports these files through the `@master-data` alias (webpack and Jest). `frontend/src/config/masterData.test.js` checks every file against its schema, checks that codes are unique and that links between lists point to real codes.

To add a record: add it to the list with a new `code`, add its `labelKey` text to the website's messages when it has one, then run the website's tests.
