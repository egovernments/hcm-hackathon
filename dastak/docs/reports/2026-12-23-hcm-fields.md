# 2026-12-23: HCM check field view (#274)

## What changed

- New read-only endpoint `GET /api/debug/hcm-fields?visitId=<id>` (behind `CHECK_PASSWORD`).
  `/api/debug/hcm-check` and `/api/debug/hcm-raw` are unchanged, so their responses keep the same shape.
- On the HCM check page, tapping a visit now also shows one table per HCM record: field path, whether
  it is mandatory and why, the value HCM returned, and ✓/✗. Mandatory fields that are empty come
  first, in red. Below that are the eligibility and delivery checklists per child, then any other
  checklist (service) records.
- Rules, each with its citation, are in `config/hcm-fields/smc.json`.
- Tests are in `server/debug/fields.test.ts`. The fixture visit has one mandatory field empty and one
  child with no eligibility answers. Lint, typecheck and `npm test` pass.

## Mandatory fields per record type

Sources: **HCM** means HCM's models or validators (specs/SUMMARY.md b, c, g). **SMC campaign** means
the campaign's MDMS `HCM-ADMIN-CONSOLE.FormConfig` (project CMP-2026-12-22-000685), read on 23 Dec,
mapped to HCM fields through the reference app's transformer.

| Record | HCM | SMC campaign |
|---|---|---|
| Household | tenantId, memberCount, address.tenantId, address.locality.code | memberCount, address.locality.code, address.latitude, address.longitude |
| Individual | tenantId, name (the object), address[].type | name.givenName, name.familyName, dateOfBirth, gender |
| Household member | tenantId, clientReferenceId, householdId or householdClientReferenceId, individualId or individualClientReferenceId | isHeadOfHousehold |
| Project beneficiary | tenantId, projectId, clientReferenceId, beneficiaryId or beneficiaryClientReferenceId | dateOfRegistration |
| Task | tenantId, projectId, clientReferenceId, projectBeneficiaryId or …ClientReferenceId, status, resources (unless the status is a no-resource one), resources[].tenantId/productVariantId/quantity/isDelivered, address (+ tenantId, locality.code) | resources |
| Referral | tenantId, symptom, projectId | symptom, projectFacilityId, additionalFields[referredBy], additionalFields[boundaryCode] |

## Eligibility checklist

It is not an HCM service definition. Tenant kb has 24 service definitions, and none is for
Dastak_Dec_2026. The checklist is a page of the campaign's form config (`REGISTRATION` › `CHECKLIST` ›
`eligibilityChecklist`), and every question is a required Yes/No:

1. ec1: Is the child sick?
2. ec2: Is the child having fever?
3. ec3: Is the child given SPAQ for the first time? (Not administered in the previous cycle)
4. ec4: Is there any side effect to SPAQ which was administered last cycle? (shown only when ec3 is No)
5. ec5: Child has taken SP or CTX containing drugs in the past 28 days?

**Dastak does not save these answers to HCM**: there is no service record, and nothing in the task's
additionalFields. A read-only probe of all 31 tasks in the project found no `ec*` key. The reference
app keeps them as form values, which its transformer's fallback would copy into the task's
additionalFields. This is not confirmed live, because no reference-app task exists in this project.

**A delivery checklist does exist in the form config**, against specs/smc-campaign-config.md. Its
three required checkboxes are: Give 2 AQ tablets to caregiver; written the child's ID on the child
card; health talk on SPAQ for days 2 and 3. Dastak does not save these either.

No other checklist (service) records reference any Dastak visit checked.

## Seen on a real visit (read-only, live sandbox)

Every individual is missing `name.familyName` (campaign). Adults are missing `dateOfBirth`
(campaign), because Dastak sends a date of birth only for children. Referrals would miss
`projectFacilityId` and the two additionalFields the campaign requires.

## Not done

How Dastak writes to HCM is unchanged; that is Tahera's decision. Screenshots stay out of git.
