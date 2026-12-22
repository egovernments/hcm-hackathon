---
name: hcm-hack-verify
description: Verify Dart/Flutter changes to the field worker app inside the hcm-hackathon repo (health-campaign-field-worker-app/) — FVM-pinned Flutter 3.22.2, melos bootstrap, build_runner, analyze and tests, plus a check of the diff against the codebase's coding and testing rules. Use after editing Dart code under health-campaign-field-worker-app/, or when asked to run codegen, analyze or tests there.
---

# HCM hackathon verify (Flutter)

`FWA` below = `<repo>/health-campaign-field-worker-app`. All Flutter commands
run with the pinned SDK.

## SDK: always Flutter 3.22.2 / Dart 3.4.3

CI pins it (`FWA/.github/workflows/dart.yml`). A newer `flutter` on PATH
drifts codegen and breaks analyze, so never use the bare `flutter`/`dart`.

1. If `FWA/.fvm/flutter_sdk/bin/flutter` exists, prefix every command's PATH:
   `export PATH="$FWA/.fvm/flutter_sdk/bin:$PATH"` and confirm
   `flutter --version` reports 3.22.2.
2. If it doesn't: locate fvm (`command -v fvm || ls ~/.pub-cache/bin/fvm`) and
   run `fvm use 3.22.2 --skip-pub-get` inside `FWA` (`.fvmrc` and `.fvm/` are
   gitignored there). First runs of FVM 4 may migrate its git cache for a few
   minutes — run it in the background. If fvm isn't installed, ask before
   installing (`dart pub global activate fvm` downloads from pub.dev).

## Steps

1. **Scope.** `git status --porcelain -- health-campaign-field-worker-app`.
   Group changed `.dart` files by package root
   (`apps/health_campaign_field_worker_app` or `packages/<name>`).
2. **Bootstrap** (first time in a clone, or after a `pubspec.yaml` change).
   From `FWA`: `dart pub get && dart run melos bootstrap` (melos ^3.1 is a
   workspace dev-dependency). It writes `pubspec_overrides.yaml` files so the
   app uses local `packages/*` — machine-local, gitignored, never commit them.
   Its post hook runs `melos generate` across all packages: slow, run it in
   the background. CI instead appends `dependency_overrides` to the app's
   `pubspec.yaml`; don't copy that locally.
3. **Code generation** (only if needed): a changed file has a
   `part '*.g.dart'`, `'*.freezed.dart'` or `'*.mapper.dart'` directive, or
   routes changed. Inside that package:
   `dart run build_runner build --delete-conflicting-outputs`.
   Never use `--build-filter` (it deletes other committed generated files; if
   it happened, restore with
   `git status --short | grep '^ D' | awk '{print $2}' | xargs git checkout --`).
4. **Analyze** changed files from their package directory:
   `flutter analyze --no-fatal-infos --no-fatal-warnings <files>`. Report
   issues in changed files only.
5. **Test.** If the package has `test/`, from inside it:
   `flutter test --no-pub [test/<file>]`. `--no-pub` reuses the melos-resolved
   config. If a package's tests won't compile due to a stale `.dart_tool`, run
   them from the app dir with a relative path (`../../packages/<pkg>/test/<file>`).
   Note `digit_flow_builder` has no tests; the app's `test/integration_test/`
   is stale scaffolding.
6. **Report** the commands and results. Say plainly what was skipped or failed,
   with output.

## Coding rules to check the diff against

- Follow the package's `analysis_options.yaml`: single quotes, relative
  imports, no dynamic calls.
- Never hand-edit generated files (`*.g.dart`, `*.freezed.dart`,
  `*.mapper.dart`, `*.gr.dart`) or `pubspec_overrides.yaml`.
- Shared behaviour belongs in `packages/*`, not duplicated in the app.
- BLoC: on failure emit an error state, don't rethrow after `emit`; use
  `Future.wait` for independent queries; avoid `findAllSync()` on the main thread.
- Offline-first: don't add parallel sync paths or change sync locking/ordering
  without reading the sync docs. Data reaches the server late and out of order
  (`clientReferenceId`, `rowVersion`).
- **Dart 3.4 only.** Don't use `Row`/`Column` `spacing:` (use `SizedBox`),
  `Color.withValues`, null-aware collection elements (`?x`), dot shorthands,
  wildcard `_` variables, or digit separators.

## Testing rules

- New logic in BLoCs, utils or executors gets a unit test next to the
  package's existing tests.
- Widget tests that open a `Popup` from `digit_ui_components`: set
  `tester.view.physicalSize = const Size(414, 896)`, `devicePixelRatio = 1.0`,
  `addTearDown(tester.view.reset)` (taps silently miss at 800x600); never
  `pumpAndSettle` inside these dialogs — pump explicit frames; after a toast,
  `await tester.pump(const Duration(seconds: 6))`; load real localisation strings.
