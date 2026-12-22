# config

Everything tenant-specific. No campaign value, product id, quantity rule or
SOP belongs in the code — it belongs in `tenants/<TENANT>.json`, and where HCM
knows the real answer, HCM wins.

- `index.ts` — the shape, the loader (picks the file from `TENANT`), the live
  overlay, and `quantityDue()`.
- `tenants/kb.json` — the hackathon sandbox tenant.

**Two things in `kb.json` are not real yet.** `projectId` and every
`productVariantId` are placeholders, to be resolved at runtime from HCM
(project search, product variant search) and overlaid via `applyLiveOverlay`.
And the four `sopScenarios` are **drafts** we wrote from the generic HCM
delivery flow — `normal_delivery`, `refusal`, `head_of_household_away`,
`health_referral`, each carrying `"draft": true`. They are not any real
campaign's SOP and must be replaced by the campaign's own before this goes in
front of a worker.

`mandatoryFields` marks each required field with where it comes from. Only
`askByVoice: true` fields can ever become a spoken gap — a system-generated
individual id is mandatory for HCM and must never be asked at a door.

## How to run

Loaded at boot; the server logs the tenant, product count and scenario count.
`TENANT` selects the file and defaults to `kb`.

## How to test

```bash
cd dastak && npm run typecheck
node -e "console.log(require('./dist/config').loadTenantConfig('kb').tenantId)"
```

## Status

Shape, loader, overlay and `kb.json` are written. The overlay function exists
but nothing reads from HCM yet, so the placeholders are still placeholders.

## Known issues

- `mandatoryFields` is drawn from the HCM mapping in `specs/SUMMARY.md`. Where
  that mapping has open questions, this list inherits them.
- `applyLiveOverlay` replaces whole keys rather than merging within them. That
  is deliberate — a product list half from HCM and half from placeholders would
  be worse than either — but it means a partial HCM read must not be passed in.
- No schema validation beyond a presence check at boot.
