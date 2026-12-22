# Changelog

All notable changes to the reporting layer. Newest first. Add an entry with every change.

## Unreleased

### Changed
- Moved the reporting layer from `reporting/` to `hackathon/reporting/`.

### Added
- Coverage and distribution report by area and cycle, with its SQL and a plain-language explanation.
- Children list, one row per child and dose. Personal details are masked unless `SHOW_PERSONAL_DATA=true`.
- Chat with Claude: asks until report type, area and period are settled, previews with made-up data, refuses what it cannot answer.
- Column selection and arranging (drag, arrows or chat), including country and state in the children list.
- CSV download of the rows on screen.
- Tenant and campaign selection per request.
- Stage-wise team plans and data context.

### Known limitations
- No sign-in or area permissions: run on localhost only.
- SMC campaigns only. Stock and registration reports are not built.
- At most 5,000 rows; no background jobs yet.
- Reads `dm_` and entity tables; moving to `stg_` or prepared tables is pending.
