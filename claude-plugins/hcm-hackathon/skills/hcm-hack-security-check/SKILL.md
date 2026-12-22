---
name: hcm-hack-security-check
description: Security check for work in the hcm-hackathon repo — reviews the branch diff across all stacks (Flutter, Java, Node, React, helm) for secrets, PII leaks and weakened protections, and runs the field worker app's tools/security VAPT suite when asked or before a demo build. Use when asked for a security check, VAPT check or security review, or before pushing or opening a PR in hcm-hackathon.
---

# HCM hackathon security check

The repo is shared by every hackathon team and its branches are pushed to
GitHub, so anything committed is effectively published.

## 1. Review the diff (always)

Diff the work against main: `git diff main...HEAD` plus `git diff HEAD`
(staged and unstaged). Look for:

- **Secrets anywhere:** tokens, passwords, API keys (incl. `REACT_APP_GMAPS_API_KEY`
  values), private URLs, kubeconfigs, `*.tfstate`, `.env*`, `key.properties`,
  keystores, `application.properties` with real credentials. Never add
  `health-campaign-devops/infra-as-code/terraform/dev/terraform.tfstate`
  (deliberately excluded — live cluster credential).
- **Personal data:** beneficiary names, phone numbers, IDs, GPS points in
  logs (`print`, `debugPrint`, logger, `console.log`, `log.info`) or in
  committed sample/test data. Use synthetic data.
- **Flutter / Android** (`health-campaign-field-worker-app/`): new `http://`
  endpoints, `badCertificateCallback`, weakened SSL pinning; new
  `exported="true"` components in `AndroidManifest.xml`; `debuggable`,
  `allowBackup` or `usesCleartextTraffic` on; minify/obfuscation off in
  `android/app/build.gradle`; root/screen-capture checks bypassed
  (`lib/app_security.dart`).
- **Backend:** auth checks removed or bypassed, tenant isolation broken
  (queries/topics without `tenantId`), SQL built by string concatenation,
  new unauthenticated endpoints.
- **Frontend:** `dangerouslySetInnerHTML` with server data, tokens in
  localStorage logs, proxy targets pointed at production.

Report each finding with file:line and why it matters; say so if there are none.

## 2. Field worker app VAPT suite (if asked, or before a demo APK)

Run from `health-campaign-field-worker-app/tools/security`:
`bash run_all_security_tests.sh`.

- `test_obfuscation.sh` is static (checks `build.gradle`, `build_obfuscated.sh`).
- `test_broadcast_receivers.sh`, `test_root_detection.sh`,
  `test_platform_usage.sh` need `adb` and a device with `com.digit.hcm`
  installed — they drive that device, so ask first. With no device
  (`adb devices`), run only `bash test_obfuscation.sh` and say the rest were skipped.
- The suite overwrites the tracked `security_test_report.md`: show the summary,
  don't commit the regenerated report unless asked.

## 3. Report

Diff findings first, then suite results (passed / failed / skipped) with the
failing checks' output.
