---
name: hcm-hack-uc05-anomaly-flags
description: Code map and design guide for hackathon use case 05 "Field Activity & Anomaly Flags" in hcm-hackathon — where field activity data (tasks, stock, registrations, attendance, location, face-auth events) originates and flows to dashboards, the existing unwired anomaly detection service, and mechanisms (PGR workflow, notifications, checklists) to follow a flag to closure. Use when designing, building or demoing anomaly/outlier flags, supervisor alerts or flag-closure workflows in HCM.
---

# UC05 — Field Activity & Anomaly Flags

> "Spot what doesn't add up in the field while there's still time to fix it,
> and follow every flag through to closure." (`hackathon/usecases.yml`, id "05";
> SPOC Subham, Andrew; SMEs Ghanshyam, Anirudh, Sandra.)

Prefixes: `FWA` = `health-campaign-field-worker-app`, `APP` = `FWA/apps/health_campaign_field_worker_app`,
`HS` = `health-campaign-services/health-services`, `CS` = `health-campaign-services/core-services`,
`M19` = `DIGIT-Frontend/health/micro-ui-react19/web/packages/modules`.

## Start here: prior art that is built but not wired

`APP/lib/services/anomaly_detection_service.dart` already defines four flags
with thresholds: `LOCATION_VELOCITY_ANOMALY` (default 30 km/h),
`REPEATED_PIN_USE` (3 in a row), `MISSED_REVERIFICATION`, `FALLBACK_OVERUSE`
(>50% over a window of 10). Flags are meant to be stored as a comma-separated
`anomalyFlags` on `FaceAuthEvent`
(`FWA/packages/digit_data_model/lib/models/entities/face_auth_event.dart`).
**Nothing calls the service**, and there is no backend endpoint for
`FaceAuthEvent` in health-campaign-services. Background:
`FWA/docs/FACE_RECOGNITION_TECHNICAL_DOCUMENTATION.md`.

## Where field activity comes from

- **Device (offline-first):** `APP/lib/data/sync_service_mapper.dart` lists
  synced entities: task, stock, stockReconciliation, household,
  householdMember, individual, projectBeneficiary, attendance, complaints
  (`pgrService`), service (checklists), referral, hFReferral, sideEffect,
  userAction, userLocation, faceAuthEvent. Local tables:
  `FWA/packages/digit_data_model/lib/data/local_store/sql_store/tables/`.
- **Location trail:** `FWA/packages/digit_location_tracker/lib/bloc/location_tracker_service.dart`
  writes periodic `UserAction` records (wired via `APP/lib/utils/background_service.dart`).
- **Server topics** (each service's `src/main/resources/application.properties`):
  `HS/project` — `save-/update-project-task-topic` (+ bulk), `save-project-beneficiary-topic`,
  `save-user-action-project-topic`, `save-location-capture-project-topic`
  (`service/LocationCaptureService.java`), `project-staff-attendance-health-topic`;
  `HS/stock` — `save-/update-stock-topic`, `create-stock-reconciliation-bulk-topic`;
  `HS/household` — `save-household-topic` (`household-indexer.yml` → `householdIndex-v1`).
- **Transformer → ES** (`HS/transformer`): consumers for project task, stock,
  project staff, project, facility, service task → `*-index-v1` topics.
  Models in `models/downstream/` (e.g. `ProjectTaskIndexV1` has quantity,
  isDelivered, lat/long, boundary levels). It does **not** index household,
  beneficiary, attendance, user-action or referral — rules on those need a
  new handler or direct DB/index queries. No tests in transformer.
- **Dashboards:** web `M19/health-dss` (`hooks/useGetChartV2.js` →
  `/dashboard-analytics/dashboard/getChartV2`; `hooks/useSimpleElasticSearch.js`,
  `hooks/useUserTrackingData.js` reads `user-sync-index-v1`/`project-staff-index-v1`;
  `components/UserActivityTracking/`); mobile `FWA/packages/digit_dss`.
  Chart configs are **not in the repo** (`CS/dashboard-analytics/.../ChartApiConfig.json` is `{}`).

## Existing validation (shape only, not plausibility)

`HS/project/src/main/java/org/egov/project/validator/{task,beneficiary,staff,facility,useraction}/`
(e.g. `task/PtResourceQuantityValidator.java`, `useraction/UaBoundaryValidator.java`),
`HS/stock/.../validator/`. No outlier/threshold logic exists anywhere server-side.

## Following a flag to closure

- **PGR workflow** (`CS/pgr-services`): states PENDINGFORASSIGNMENT →
  PENDINGATLME → RESOLVED / REJECTED → CLOSEDAFTERRESOLUTION; actions APPLY,
  ASSIGN, REASSIGN, RESOLVE, REJECT, REOPEN, RATE; SLA `pgr.business.level.sla`.
  Web inbox `M19/pgr` (`PGRInbox.js`, `PGRDetails.js`); mobile complaints flow.
  Reusing PGR (a flag = a service request) gets assignment, audit and SLA for free.
- **Notifications:** `HS/health-notification-service` already consumes task,
  stock and referral topics with MDMS-driven rules (read its README) →
  `HS/egov-notification-push` (FCM; `/push/v1/_send`).
- **Verification visits:** checklists via `CS/service-request` (`save-service`).
- **Supervisor roles:** `APP/lib/models/entities/roles_type.dart`
  (DISTRICT_/FIELD_/TEAM_/HEALTH_FACILITY_SUPERVISOR); inbox `CS/inbox`,
  `M19/health-dss/src/pages/employee/Inbox.js`.

## Design guidance

- Decide early **where** a rule runs: on device (instant, works offline, sees
  only local data), in a Kafka consumer (sees everyone, near-real-time), or
  batch over ES (simplest for a demo, uses existing indexes).
- Sync is late and out of order — key on `clientReferenceId`/`rowVersion`,
  and use client timestamps, not arrival time, for velocity/time rules.
- Thresholds belong in MDMS-style config, not constants, so SMEs can tune them.
- Central-instance mode prefixes topics/indexes with tenant (e.g. `ba-stock-index-v1`).

## Build / test

Flutter → `hcm-hack-verify`. Java services → `mvn test` (Java 17; see
`hcm-hack-stack` if `mvn` is missing); `LOCALSETUP.md` in project, stock,
household, individual, pgr-services, dashboard-analytics, inbox.
React → `npm run dev:dss` / `dev:pgr` from `DIGIT-Frontend/health/micro-ui-react19/web`.
