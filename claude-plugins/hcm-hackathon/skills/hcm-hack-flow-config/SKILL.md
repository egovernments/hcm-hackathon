---
name: hcm-hack-flow-config
description: Change JSON-driven flow and form configs of the HCM field worker app inside the hcm-hackathon repo (digit_flow_builder flows such as registration, complaints, manage stock, stock reconciliation, closed household, attendance, polio, HF referral). Use when editing health-campaign-field-worker-app/apps/health_campaign_field_worker_app/lib/sampleJsonConfigs/, designing a new flow page/action/widget, or when a flow change doesn't show up on a device.
---

# HCM hackathon flow config

`FWA` = `health-campaign-field-worker-app`, `APP` = `FWA/apps/health_campaign_field_worker_app`.

## Where a flow's config comes from at runtime

`APP/lib/utils/flow_navigation_utils.dart` loads flows in this order:

1. **Server (wins):** MDMS `HCM-ADMIN-CONSOLE.FormConfig`, filtered by the
   selected project's `referenceID` (`APP/lib/blocs/project/project.dart`),
   cached in SharedPreferences `app_config_schemas`.
2. **Bundled fallback:** the Dart maps in `APP/lib/sampleJsonConfigs/*.dart`,
   used only when nothing was downloaded. Call sites in `APP/lib/pages/home.dart`
   pair each schema key with its sample.

So an edit made only in a sample won't show on a device that already fetched
the server config. Always say so. In the hackathon the server records live on
shared envs (unified-dev / unified-qa) that you may not be able to edit — to
demo a sample change, clear app data or use a project with no server FormConfig.

## Files

- `APP/lib/sampleJsonConfigs/*.dart`: `registration_flows`,
  `registration_bednet_flows`, `registration_smc_flows`, `polio_*`,
  `manage_stock`, `stock_reconciliation`, `inventory_reports`,
  `closed_household`, `hf_referral`, `complaints`, `attendance_flows`,
  `new_settlement`, `permission_handler`.
- `APP/lib/sampleJsonConfigs/mdms_jsons_files/*.json`: MDMS-shaped records
  (keep whichever shape a file already has).
- `FWA/DIGIT_FLOW_BUILDER_CONFIG_DOCUMENTATION.md`: spec for widget `format`s,
  `onAction` types, conditions, navigation. Read the relevant section first.
- `FWA/packages/digit_flow_builder/CLAUDE.md`: how to add a widget
  (`lib/widgets/implementations/` + `widget_registration.dart`) or an action
  executor (`lib/action_handler/executors/` + `action_executor_registry.dart`).
- `FWA/packages/digit_flow_builder/flow-config-schema.json` (draft-07 schema)
  and `flow-visualizer.html` (open in a browser to see a flow graph).
- `FWA/config_changes_log.html`: audit log of config changes.

## Rules

- Make the same edit in the Dart sample and the matching JSON `data` when both
  exist, so they don't drift.
- Labels are localisation codes in UPPER_SNAKE_CASE (a lowercase code shows as
  a raw key). List new codes for the user — they need localisation entries.
- Minimal edits; preserve key order and indentation.
- Don't rename `name`, `initialPage`, page names or schema keys unless asked —
  navigation and server records refer to them by name.

## Steps

1. Find the flow: `grep -n "<PAGE_OR_KEY>" APP/lib/sampleJsonConfigs/*`.
2. Edit the Dart sample, then the matching JSON `data` block if one exists.
3. Validate: `python3 -m json.tool <file>.json > /dev/null`; analyze the Dart
   file with the pinned SDK (see `hcm-hack-verify`):
   `flutter analyze <file>.dart`.
4. Add a row at the top of `FWA/config_changes_log.html` following its "How to
   update this log" section.
5. Report what changed, new localisation codes, and that the server FormConfig
   must change too for devices that already synced.
