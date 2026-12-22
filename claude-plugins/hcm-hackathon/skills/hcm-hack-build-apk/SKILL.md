---
name: hcm-hack-build-apk
description: Build a demo APK of the HCM field worker app from the hcm-hackathon repo — writes the app's .env for a chosen DIGIT backend, optionally bumps the version, and builds a release (debug-signed) or profile APK with the FVM-pinned Flutter 3.22.2. Use when asked to build, generate or produce an APK, or a build to put on a phone, in the hcm-hackathon repo.
---

# HCM hackathon build APK

App dir: `health-campaign-field-worker-app/apps/health_campaign_field_worker_app`
(`APP` below). This repo is not set up like product HCM repos:

- **No Makefile, no `key.properties`.** `android/app/build.gradle` signs
  release builds with the **debug key**. Fine for demos, but such an APK
  cannot update an HCM install signed with a different key — uninstall first.
- **No `.env` in git.** The app loads `APP/.env` (flutter_dotenv); it is
  gitignored. The CI workflow
  `health-campaign-field-worker-app/.github/workflows/build-apk.yml` ("Create
  Environment Configuration" step) is the template.
- **Version has no build number**: `version: 2.2.0` in `APP/pubspec.yaml`.

## Rules

- Never commit `.env*`, `pubspec_overrides.yaml`, `.fvm/` or build outputs.
- Builds take several minutes: run them in the background.
- Don't `adb install`, upload or share the APK unless asked.

## Steps

1. **SDK.** Set up the pinned Flutter exactly as in `hcm-hack-verify`
   (`.fvm/flutter_sdk/bin` first on PATH; confirm 3.22.2).
2. **Backend.** If `APP/.env` exists, show `BASE_URL`, `TENANT_ID`, `ENV_NAME`
   and `HIERARCHY_TYPE` and ask whether to keep them. Otherwise ask which
   backend to target, then write `APP/.env` from the CI template. CI defaults:
   `BASE_URL="https://unified-qa.digit.org/"`, `MDMS_API_PATH="mdms-v2/v1/_search"`,
   `TENANT_ID="mz"`, `ACTIONS_API_PATH="access/v1/actions/mdms/_get"`,
   `HIERARCHY_TYPE="CONSOLEHCM"`, `ENV_NAME="QA"`, `SYNC_DOWN_RETRY_COUNT=3`,
   `RETRY_TIME_INTERVAL=5`, `CONNECT_TIMEOUT/RECEIVE_TIMEOUT/SEND_TIMEOUT=120000`,
   `CHECK_BANDWIDTH_API="/health-project/check/bandwidth"`, `FACE_AUTH_ENABLED=false`.
3. **Version** (folded in from the old version-bump skill). Show the
   `version:` line. If the APK will be installed over an earlier demo build,
   Android needs a higher versionCode: offer `X.Y.Z+N` (first time `+1`), and
   never lower `N`. Change only that line.
4. **Dependencies.** If `APP/pubspec_overrides.yaml` is missing, run the melos
   bootstrap from `hcm-hack-verify` first, so the app builds against the local
   `packages/*` (that is what CI's override step does).
5. **Codegen** in `APP`: `dart run build_runner build --delete-conflicting-outputs`.
6. **Build** in `APP`:
   - release: `flutter build apk --release`
   - profile + test driver: `flutter build apk -t lib/main_driver.dart --profile`
   - obfuscated: read `APP/build_obfuscated.sh` first and follow it.
7. **Report** the APK path
   (`APP/build/app/outputs/flutter-apk/app-release.apk` or `app-profile.apk`),
   size (`ls -lh`), version, the backend it points at, and build errors in full.
