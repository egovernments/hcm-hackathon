# hcm-hackathon

Source snapshot of the eGov HCM stack for the hackathon, consolidated into a
single repository.

This is a **flat snapshot**, not a set of forks or submodules. The six source
repositories were cloned from `egovernments`, their `.git` directories removed,
and their files committed here as ordinary content. There is no upstream link:
`git pull` will not bring in changes from the original repos, and changes here
cannot be sent back as pull requests.

## Provenance

Every directory below was taken from a public `egovernments` repository at an
exact commit. To diff against upstream or re-sync by hand, use these:

| Directory | Source repo | Branch | Commit | Subtree taken |
|---|---|---|---|--- |
| `DIGIT-Frontend` | DIGIT-Frontend | `master` | 81cd3724930b | health/micro-ui health/micro-ui-react19 |
| `DIGIT-Frontend-core` | DIGIT-Frontend | `develop` | 1cdd2903583a | micro-ui |
| `DIGIT-UI-LIBRARIES` | DIGIT-UI-LIBRARIES | `develop` | 961a464b35bc | react |
| `health-campaign-devops` | health-campaign-devops | `master` | 22866472b95c | full |
| `health-campaign-field-worker-app` | health-campaign-field-worker-app | `master` | c091b21626cc | full |
| `health-campaign-services` | health-campaign-services | `master` | 7176989a28ae | full |

`DIGIT-Frontend` and `DIGIT-Frontend-core` come from the same repository on two
different branches — the modules are split across `master` and `develop`.

The three frontend directories are **partial**: only the subtrees listed above
were checked out, not the whole repository.

## Where each module lives

Several modules are not where their common names suggest:

| You want | Path |
|---|--- |
| hrms | `DIGIT-Frontend/health/micro-ui-react19/web/packages/modules/health-hrms` |
| pgr | `DIGIT-Frontend/health/micro-ui-react19/web/packages/modules/pgr` |
| dashboard | `DIGIT-Frontend/health/micro-ui-react19/web/packages/modules/health-dss` |
| campaign manager | `DIGIT-Frontend/health/micro-ui-react19/web/packages/modules/campaign-manager` |
| **microplan** | `DIGIT-Frontend/health/micro-ui/web/micro-ui-internals/packages/modules/microplan` — **not** in the React 19 tree, only in the legacy health tree |
| core | `DIGIT-Frontend-core/micro-ui/web/packages/modules/core` |
| **workbench** | `DIGIT-Frontend-core/micro-ui/web/packages/modules/workbench` — module source is on `develop`; the React 19 tree only has a `builds/workbench-ui` shell |
| **boundary** | not a module — the boundary screens (`BoundaryHierarchyConfig`, `UploadBoundary`, `BoundaryHierarchyTypeAdd`) live inside `workbench` |
| components / libraries | `DIGIT-UI-LIBRARIES/react/{ui-components,react-components,libraries,css,svg-components}` |
| backend services | `health-campaign-services/` |
| deployment | `health-campaign-devops/` |
| Flutter field worker app | `health-campaign-field-worker-app/` |

## Integrated campaigns (The Outliers, use case 07)

Several campaigns become one, so a family gets one visit for everything planned in its boundary.

| Part | Path |
|---|---|
| How it works, and the format | `health-campaign-services/health-services/project-factory/INTEGRATED_CAMPAIGNS.md` |
| Visit screens in the field app | `health-campaign-field-worker-app/apps/health_campaign_field_worker_app/lib/integrated_campaign/` |
| Demo web app, runs without a backend | `integrated-campaign-app/` |
| Synthetic data, demo videos, privacy note | `integrated-campaign-data/` |

Before you use it:

- **Campaign admins:** merge campaigns while they are drafts. A source that has already created projects keeps them, next to the merged ones.
- **Field workers:** deliver from the Integrated Visit screen. After a delivery there, the normal delivery screens can show a person as done for everything.
- **Everyone:** the field app part has not yet been run on a phone against a live server.

## Working here

Clone once and everything is present — no bootstrap step:

```bash
git clone https://github.com/egovernments/hcm-hackathon.git
```

Commit directly to this repo. Because there is no fork relationship, pushing
here never touches the production `egovernments` repositories.

## Pulling an upstream fix

There is no automatic path. Fetch the file from the source repo and apply it:

```bash
# example: refresh one module from upstream DIGIT-Frontend master
git clone --filter=blob:none --no-checkout https://github.com/egovernments/DIGIT-Frontend.git /tmp/df
git -C /tmp/df sparse-checkout set health/micro-ui-react19/web/packages/modules/pgr
git -C /tmp/df checkout master
rsync -a --delete /tmp/df/health/micro-ui-react19/web/packages/modules/pgr/ \
  DIGIT-Frontend/health/micro-ui-react19/web/packages/modules/pgr/
```
