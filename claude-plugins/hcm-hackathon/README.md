# hcm-hackathon — Claude Code plugin (team Unknown)

Skills that help Claude Code work in this repo during the HCM Hackathon.

| Skill | Use it for |
|---|---|
| `hcm-hack-stack` | Where every module really lives; how to build, run and test each stack |
| `hcm-hack-verify` | Flutter 3.22.2 (FVM) setup, melos bootstrap, codegen, analyze, tests |
| `hcm-hack-build-apk` | Demo APK: write `.env` for a backend, version bump, build |
| `hcm-hack-flow-config` | Editing digit_flow_builder JSON flows and their server/bundled precedence |
| `hcm-hack-security-check` | Diff review for secrets/PII across stacks + the app's VAPT suite |
| `hcm-hack-commit` | Team branches, protected `main`, commit style, dashboard attribution |
| `hcm-hack-uc05-anomaly-flags` | Use case 05 code map (primary) |
| `hcm-hack-uc07-integrated-campaigns` | Use case 07 code map |
| `hcm-hack-uc09-sop-uat` | Use case 09 code map |

Claude picks a skill automatically when your request matches it, or you can
call one directly: `/hcm-hackathon:hcm-hack-verify`.

## Install

From GitHub, once this branch is pushed (quote the source — the branch name
contains slashes):

```bash
claude plugin marketplace add 'egovernments/hcm-hackathon#team/unknown/claude-plugin'
claude plugin install hcm-hackathon@hcm-hackathon-team-unknown
```

From a local clone (check out `team/unknown/claude-plugin` first), run this in
the directory that contains the clone:

```bash
claude plugin marketplace add ./hcm-hackathon
claude plugin install hcm-hackathon@hcm-hackathon-team-unknown
```

Inside a Claude Code session, the same commands work as
`/plugin marketplace add …` and `/plugin install …`.

## Prerequisites the skills expect

- Flutter work uses **Flutter 3.22.2 / Dart 3.4.3** via FVM
  (`fvm use 3.22.2` inside `health-campaign-field-worker-app/`; `.fvm/` and
  `.fvmrc` are gitignored there). Don't use a newer Flutter.
- Java 17 + Maven for services, Node 20 + yarn for project-factory,
  `gh auth login` for PRs. The skills check and ask before installing anything.

## Editing

Skills live in `skills/<name>/SKILL.md`. Keep them machine-agnostic (no
personal paths). Validate with `claude plugin validate .` from the repo root.
