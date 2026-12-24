# Field worker app: context for coding agents

Root: `health-campaign-field-worker-app/` (all paths below are relative to it). Written 2026-12-22 from branch `the-daily-dozen` (HEAD `3e88c2b`) by reading code; nothing was built or run. **(inferred)** marks claims not verified in code.
`APP` = `apps/health_campaign_field_worker_app`, `LIB` = `APP/lib`, `PKG` = `packages`.

## 1. At a glance
- Flutter app (Android is the target; `ios/`, `macos/` exist) for health campaigns: registration, delivery, stock, attendance, referrals, complaints, surveys, dashboards. Offline-first.
- Melos monorepo: one app, 17 packages. App version 2.2.0.
- Much of the UI is **JSON-driven** (`digit_flow_builder` + `digit_forms_engine`), configured from MDMS, with bundled fallbacks.
- Toolchain (CI + hackathon guide): **Flutter 3.22.2, Java 17, Android SDK 34**. Do not upgrade. `applicationId` `com.digit.hcm`.

## 2. Team changes and project folders
- History of this dir on the branch: `c6c2783` (source snapshot) and `54feb27` (team: adds `hackathon/*.md`, updates `APP/pubspec.lock`). **No app source changes by the team** (as of HEAD).
- `.claude/` holds only `settings.json`, which enables the `frontend-design` plugin. No CLAUDE.md, skills or agents. There is **no hackathon folder inside `.claude/`**.
- `hackathon/` (sibling of `.claude/`):
  - `HACKATHON_CONTEXT.md`: use case "Supervisor Next Best Action", scope, decision log, open questions.
  - `HACKATHON_GUIDELINES.md`: rules, submission, judging, build/deploy. States the repo is **public**.
  - Both refer to an `ARCHITECTURE.md` that is not in this repo checkout.
- Repo root `../hackathon/` is separate (team/use-case registry).

**Supervisor insights page (in code)**: home tile (role code contains `SUPERVISOR`) -> `LIB/pages/insights/insights_brief.dart`. Calls: `LIB/data/insights/api_insights_repository.dart` (contract: `health-campaign-services/insights-engine/docs/APP_API_CONTRACT.md`). Sends the project's `referenceID` as campaign and the selected boundary. `.env` `INSIGHTS_API_URL`: full address or path on `BASE_URL`; empty = labelled sample data. Each card: severity, days in a row if repeated, issue, team, place, then each action with its evidence and Accept / Reject; rule and version are not shown. Answers are kept on the page (`_drafts`) and sent together by "Submit review", one `decision/_create` per action; there is no Suggest in the app; a rejection always sends a reason code. Online only, nothing saved on the phone. Still planned: the push "Insights received".

## 3. Packages (`PKG/`)
| Package | Does |
|---|---|
| `digit_data_model` | Core entities, Drift SQL tables, oplog, local + remote repositories. Everything data depends on it |
| `sync_service` | Sync up/down orchestration and cross-isolate `SyncLock` |
| `digit_flow_builder` | JSON to screens: flows, widget/action registries, FlowBuilder routes, debug overlay |
| `digit_forms_engine` | JSON-schema multi-page forms with validation |
| `digit_crud_bloc` | Generic entity search/CRUD bloc with relationship traversal |
| `digit_data_converter` | Form data to entity models |
| `digit_formula_parser` | Expression evaluation for configs |
| `attendance_management` | Attendance registers and logs |
| `survey_form` | Supervisor checklists (routes under `surveyForm`) |
| `transit_post` | Transit-point vaccination |
| `digit_dss` | In-app dashboard |
| `digit_scanner` | QR and GS1 barcode scanning |
| `digit_face_verification` | Offline face verification (MobileFaceNet + ML Kit); path dependency |
| `digit_location_tracker` | Location tracking (call in background service is commented out) |
| `digit_firebase_services` | Firebase core/crashlytics wrapper |
| `digit_showcase` | Coach-mark overlays |
| `dart_mappable_builder` | Forked mapper code generator (app pulls it by git ref from upstream, not from this folder) |

Most packages are also declared with hosted versions in `APP/pubspec.yaml`. **Edits under `PKG/` only reach the app if `pubspec_overrides.yaml` points to them** (`melos bootstrap` writes it; `usePubspecOverrides: true`). No override file exists in the current checkout, and plain `flutter pub get` resolves hosted copies (only `digit_face_verification` is a path dependency).

## 4. App layout (`LIB/`)
| Path | Contents |
|---|---|
| `main.dart` | Init order: mappers, prefs, `.env`, root check, Dio, Isar, encrypted SQL, background service, FCM |
| `app.dart` | `MainApplication`: root providers/blocs, custom action executor registration, localization delegates |
| `pages/` | Screens. `authenticated.dart` (authenticated shell, sync, downsync listeners, notification taps), `home.dart` (home cards, flow launch; very large) |
| `blocs/` | `app_initialization`, `auth`, `project`, `localization`, `push_notification`, downsyncs, `peer_to_peer`, `face_auth`, `unique_beneficiary_id`, `root_detection`, `error` |
| `data/` | `remote_client.dart` (Dio), `network_manager.dart`, `sync_registry.dart`, `sync_service_mapper.dart`, `repositories/`, `local_store/` |
| `executors/` | Flow actions: stock balance, identifier status, ID pool load, downsync navigation |
| `models/` | MDMS/app config, entities, enums; `model_configs/*.json` feed mason codegen |
| `sampleJsonConfigs/` | Bundled flow configs (fallbacks) |
| `widgets/`, `utils/`, `services/`, `notification_handlers/` | UI parts; constants, env, background service, i18 keys; face auth and location; FCM tap handlers |

## 5. State management and routing
- `flutter_bloc` with `freezed` events/states; repositories injected via `RepositoryProvider` (`LIB/widgets/network_manager_provider_wrapper.dart`). Observer: `LIB/blocs/app_bloc_observer.dart`.
- Globals/singletons matter: `envConfig`, `Constants`, `AppSharedPreferences`, `FlowBuilderSingleton`, `CrudBlocSingleton`, `SyncServiceSingleton`, `LocalizationParams`. The background isolate re-initialises its own.
- `auto_route` 8: `LIB/router/app_router.dart` (generated `app_router.gr.dart`). Package route modules are listed in `@AutoRouterConfig`.
  - Unauthenticated: `language_selection` (initial), `login`, `scanner`, `device-change-reason`.
  - Authenticated: `select-project` (initial), `select-boundary`, `home`, `profile`, `dashboard`, `surveyForm/*`, `dynamic/:pageName` (all JSON flows), face, peer-to-peer, reports.
- `build.yaml` limits auto_route generation to `lib/pages/**` and `lib/router/**router.dart`.

**JSON flows.** On project selection, `LIB/blocs/project/project.dart` fetches MDMS form configs (filtered by project reference id) and stores them in SharedPreferences `app_config_schemas`. `home.dart` reads that key, calls `FlowRegistry.setConfig(flows)` and pushes `FlowBuilderHomeRoute(pageName: initialPage)`. If there is no downloaded schema, it falls back to `sampleJsonConfigs/`. So editing a sample file may have no visible effect on a configured server. Reference doc: `DIGIT_FLOW_BUILDER_CONFIG_DOCUMENTATION.md`.

## 6. Offline storage
| Store | Holds | Where |
|---|---|---|
| Drift/SQLite, encrypted (SQLCipher) | Domain entities, localization strings. `schemaVersion` 13 | `PKG/digit_data_model/lib/data/local_store/sql_store/` (`tables/`, `package_tables/`) |
| Isar (instance `HCM`) | Oplog, app config, service registry, project types, row versions, dashboard config | `PKG/digit_data_model/.../no_sql/schema/oplog.dart`, `LIB/data/local_store/no_sql/schema/` |
| Secure storage | Tokens, user info, DB key, sync lock | `LIB/data/local_store/secure_store/` |
| SharedPreferences | Selected locale/project/boundary, `app_config_schemas`, flags | `LIB/data/local_store/app_shared_preferences.dart` |

Adding/changing a SQL table: bump `schemaVersion` and add an `onUpgrade` step in `sql_store.dart` (fresh installs skip `onUpgrade`), then run codegen.

## 7. Sync
- Mode is `offlineFirst` (`app.dart`, `Constants.setInitialDataOfPackages`). `NetworkManager.repository<D,R>()` returns the local repository (online-only returns remote).
- Writes go to SQL plus an Isar oplog entry. `SyncService.performSync` (`PKG/sync_service/lib/data/sync_service.dart`) takes `SyncLock` (stale after 2 min), then loops up to 10 times: sync-down pending server ids, then sync-up, then 3 s pause.
- Triggers: manual sync from home, and a periodic timer in `LIB/utils/background_service.dart` (interval from MDMS `BACKGROUND_SERVICE_CONFIG` **(inferred name)**; batch size from bandwidth check).
- Per-type overrides: `CustomSyncRegistry` (complaints) and `OutsideHouseholdSiteSyncRegistry`, registered in `LIB/utils/constants.dart`.
- Server-to-device mapping: `LIB/data/sync_service_mapper.dart` and `EntityMapper` in `LIB/data/local_store/no_sql/schema/entity_mapper.dart`.
- Bulk downloads: `blocs/projects_beneficiary_downsync`, `stock_downsync`, `hf_referral_downsync`, `unique_beneficiary_id`, `data/new_settlement_downsync.dart`.
- Device-to-device transfer without network: `blocs/peer_to_peer`, `pages/peer_to_peer`.
- On project selection (`blocs/project/project.dart`): staff, projects, facilities, product variants, service definitions, boundaries, attendance, dashboard data, form configs, FCM token registration by current facility ids.

## 8. Backend APIs
`BASE_URL` + path. Dio interceptor (`LIB/data/repositories/api_interceptors.dart`) adds `RequestInfo` (auth token, user info, tenant) to every map body.

**Entity APIs are not hardcoded.** MDMS service-registry entries (`HCM-SERVICE-REGISTRY`) give `service`, `entityName`, `action`, `path`; `AppInitialized.entityActionMapping` turns them into each remote repository's `createPath`, `searchPath`, `bulkCreatePath`, and so on. To find a real path, read MDMS, not Dart.

| Fixed or env-configured path | Use |
|---|---|
| `egov-mdms-service/v2/_search` (`MDMS_API_PATH`) | All config, one call per `module.master` |
| `access/v1/actions/mdms/_get` (`ACTIONS_API_PATH`) | Role actions (home card visibility) |
| `localization/messages/v1/_search` | Strings |
| `/boundary-service/boundary-relationships/_search` | Boundaries |
| `/health-project/check/bandwidth` (`CHECK_BANDWIDTH_API`) | Sync batch size |
| `error-handler/handle-error` (`DUMP_ERROR_PATH`) | Failed sync payloads |
| `/user/_logout`, `/user/v1/_search`, `/worker/v1/_search`, `/worker/v1/bulk/_update` | Logout, users, worker registry (face auth) |
| Login, device switch, notification token | `LIB/data/repositories/remote/auth.dart`, `notification_token.dart`; paths from service registry |

## 9. Config: env, MDMS, localization
**`APP/.env`** (gitignored, not present in this checkout, loaded at runtime). Keys (defaults in `LIB/utils/environment_config.dart`): `BASE_URL`, `TENANT_ID`, `ENV_NAME`, `HIERARCHY_TYPE`, `MDMS_API_PATH`, `ACTIONS_API_PATH`, `CHECK_BANDWIDTH_API`, `DUMP_ERROR_PATH`, `CONNECT/RECEIVE/SEND_TIMEOUT`, `SYNC_DOWN_RETRY_COUNT`, `RETRY_TIME_INTERVAL`, `MIN_RAM_THRESHOLD_GB`, `FACE_AUTH_ENABLED`. If loading fails, the app **silently uses fallbacks**.

**MDMS**
- Startup (`blocs/app_initialization`): reads Isar first; only fetches when empty, then caches. **Clear app data to pick up changed app config (inferred; row-version refresh in `project.dart` may cover some of it).**
- Masters list: `searchAppConfig` in `LIB/data/repositories/remote/mdms.dart`; modules `HCM`, `common-masters`, `module-version` (names from enums in `LIB/models/entities/mdms_{module,master}_enums.dart`). Also PGR service definitions, dashboard config, admin-console form config, missed-place roles, `FACE_AUTH_CONFIG`.

**Localization**
- `blocs/localization/` fetches per module, stores in SQL, `AppLocalizations.translate(code)`. Missing code shows the raw code. `translateWithSuffix` for per-campaign labels (no fallback to base code).
- Pre-login modules: `Constants.initialLocalizationModules` (`utils/constants.dart`); boundary module is hierarchy-keyed and loaded after project selection; home cards call `triggerLocalization(module:)`.
- Keys: `LIB/utils/i18_key_constants.dart`. Pre-login English fallbacks: `blocs/localization/app_localization.dart`. New strings must be uploaded to the localization service.

## 10. Build, run, test
Quick path (from `APP`, after creating `.env`):
```bash
flutter pub get
dart run build_runner build --delete-conflicting-outputs
flutter run                      # or: flutter build apk --release
```
Monorepo path (needed to use local `PKG/` edits):
```bash
dart pub global activate melos   # root pubspec pins ^3.1.0
melos bootstrap                  # writes overrides, then runs `melos generate`
melos run analyze                # also run in CI
melos run test                   # flutter test --coverage in packages with test/
```
- `tools/install_bricks.sh` also regenerates entity code with mason and **overwrites files** (`--on-conflict overwrite`); run only when changing `model_configs/*.json`.
- Never hand-edit `*.g.dart`, `*.freezed.dart`, `*.mapper.dart`, `*.gr.dart`, `*.gm.dart`, `*.init.dart`.
- Tests: `APP/test/` (models, pages, `unique_id_flow/`, utils, MDMS repo), about 21 files; most packages have 0 to 5. `APP/test_driver/`, `lib/main_driver.dart` for driver runs. Pass/fail state unknown.
- Push: needs `android/app/google-services.json` (absent) and `-PUSE_GOOGLE_SERVICES`, otherwise the Gradle Google tasks are disabled.
- `build_obfuscated.sh` for obfuscated builds. CI: `.github/workflows/` here (`build-apk.yml`, `flutter-build-apk.yml`, `dart.yml`); GitHub does not run workflows from a subdirectory, so these are inactive in the hackathon monorepo **(inferred from GitHub behaviour)**.

## 11. Where to change X
| To change | Go to |
|---|---|
| Add a screen | `LIB/pages/` (`@RoutePage`), `LIB/router/app_router.dart`, codegen |
| Home card | `_getItems` / `homeItemsMap` in `LIB/pages/home.dart`; label in `i18_key_constants.dart`; role action + localization on server |
| A JSON-flow screen or form | MDMS admin-console form config first; fallback in `LIB/sampleJsonConfigs/` |
| New flow widget / action | `PKG/digit_flow_builder/lib/{widgets,action_handler}/`; app actions in `LIB/executors/` + register in `app.dart` |
| New push notification type | `LIB/models/entities/notification_data.dart` (`NotificationType`: STOCK, REFERRAL today), `LIB/notification_handlers/` (factory + new handler), tap wiring in `pages/authenticated.dart`, receive in `LIB/notification_service.dart` |
| FCM token registration | `blocs/push_notification/`, `_loadProjectFacilities` in `blocs/project/project.dart` |
| New REST call | Repository in `LIB/data/repositories/remote/` using the shared Dio; provide it in `app.dart` or the provider wrapper |
| New synced entity | `digit_data_model` model, table, repositories; `DataModelType`; provider wrapper; sync mapper; service-registry MDMS entry |
| New MDMS master | enums, `searchAppConfig` in `mdms.dart`, `models/app_config/`, `no_sql/schema/app_configuration.dart`, codegen |
| Roles | `LIB/models/entities/roles_type.dart` (mason-generated header) |
| Login / session | `blocs/auth/auth.dart`, `pages/login.dart`, `repositories/remote/auth.dart` |
| Env variable | `utils/environment_config.dart` and the `.env` block in workflows |
| Background sync | `utils/background_service.dart`, `PKG/sync_service/` |

**Shortest route for the insights feature (suggestion, inferred):** app-only page + bloc + remote repository calling the new API online-only, plus one `INSIGHTS` notification type and handler. Skip Drift tables and oplog sync unless offline decisions are required.

## 12. Risks and gotchas
| Risk | Detail |
|---|---|
| Public repo | Never commit `.env`, keys, server addresses or data. Decide deliberately before committing the planned `google-services.json`. |
| Local package edits ignored | See section 3 |
| First launch / key mismatch | First launch clears secure storage; DB key mismatch shows an error screen that deletes the database (unsynced data lost) |
