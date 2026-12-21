# hcm-hackathon

Workspace scaffolding for the HCM hackathon.

This repo contains **no application code**. It holds one script that clones the
six eGov repos you need into a consistent layout. Each clone is an independent
git repository with its own `.git`, cloned directly from `egovernments` — there
are no forks, and this folder is not a parent of them in git terms.

## Setup

```bash
git clone https://github.com/egovernments/hcm-hackathon.git
cd hcm-hackathon
./setup-workspace.sh
```

The script is idempotent: re-running it leaves existing clones alone and creates
only what is missing.

## Layout it produces

| Directory | Branch | Source repo | Contains |
|---|---|---|---|
| `health-campaign-services/` | `master` | `health-campaign-services` | backend services |
| `health-campaign-devops/` | `master` | `health-campaign-devops` | deployment |
| `health-campaign-field-worker-app/` | `master` | `health-campaign-field-worker-app` | Flutter app |
| `DIGIT-Frontend/` | `master` | `DIGIT-Frontend` | health UIs (sparse) |
| `DIGIT-Frontend-core/` | `develop` | `DIGIT-Frontend` | core + workbench (sparse) |
| `DIGIT-UI-LIBRARIES/` | `develop` | `DIGIT-UI-LIBRARIES` | shared components (sparse) |

`DIGIT-Frontend` is cloned twice because the modules live on two different
branches and you need both checked out at once.

## Where each module actually lives

Several modules are not where their common names suggest:

| You want | Path |
|---|---|
| hrms | `DIGIT-Frontend/health/micro-ui-react19/web/packages/modules/health-hrms` |
| pgr | `DIGIT-Frontend/health/micro-ui-react19/web/packages/modules/pgr` |
| dashboard | `DIGIT-Frontend/health/micro-ui-react19/web/packages/modules/health-dss` |
| campaign manager | `DIGIT-Frontend/health/micro-ui-react19/web/packages/modules/campaign-manager` |
| **microplan** | `DIGIT-Frontend/health/micro-ui/web/micro-ui-internals/packages/modules/microplan` — **not** in the React 19 tree, only in the legacy health tree |
| core | `DIGIT-Frontend-core/micro-ui/web/packages/modules/core` |
| **workbench** | `DIGIT-Frontend-core/micro-ui/web/packages/modules/workbench` — module source is on `develop`; React 19 only has a `builds/workbench-ui` shell |
| **boundary** | not a module — the boundary screens (`BoundaryHierarchyConfig`, `UploadBoundary`, `BoundaryHierarchyTypeAdd`) live inside `workbench` |
| components / libraries | `DIGIT-UI-LIBRARIES/react/{ui-components,react-components,libraries,css,svg-components}` |

## Notes

**Sparse checkouts.** The three frontend clones check out only the subtrees
listed above. To widen one:

```bash
git -C DIGIT-Frontend sparse-checkout add <path>
git -C DIGIT-Frontend sparse-checkout disable   # or take the whole repo
```

**Partial clones.** All six use `--filter=blob:none`: full history, file
contents fetched on demand. First `git log -p` on an old commit will pause to
download.

**No writable remote.** `origin` points at the production `egovernments` repo in
every clone. Do not push there. Add your own remote before committing shared
work.

**macOS ref collision.** `DIGIT-Frontend` upstream has branches differing only
by case (`Fix` / `fix/...`). Fetching all of them into loose refs fails on a
case-insensitive filesystem. Cloning is fine (refs arrive packed). If a later
`git fetch` errors with `cannot lock ref ... non-empty directory`, restrict the
refspec:

```bash
git -C DIGIT-Frontend config --unset-all remote.origin.fetch
git -C DIGIT-Frontend config --add remote.origin.fetch '+refs/heads/master:refs/remotes/origin/master'
git -C DIGIT-Frontend config --add remote.origin.fetch '+refs/heads/develop:refs/remotes/origin/develop'
```
