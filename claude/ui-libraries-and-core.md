# DIGIT-UI-LIBRARIES and DIGIT-Frontend-core: context for coding agents

## Read this first
- **Editing `DIGIT-UI-LIBRARIES/` or `DIGIT-Frontend-core/` has NO effect on the health app as checked in.** `DIGIT-Frontend/health` installs *published npm versions*. No JS/JSON/YAML/shell/Dockerfile/Jenkinsfile reference to either directory was found (search excluded node_modules, dist, build, lockfiles).
- The health app's installed copies in `DIGIT-Frontend/health/micro-ui-react19/web/node_modules/@egovernments/` are real directories (not symlinks). Only the health modules and health CSS are symlinked to local `packages/`.
- To change health behaviour, work inside `DIGIT-Frontend/health/micro-ui-react19/web` (override via component registry / customizations / health CSS). To ship a library change you must build and publish (or manually link/alias, *inferred*) and bump the version in every consumer.
- Local source is **newer than** what health installs, so local code may not describe runtime behaviour. Check `node_modules/.../dist` when debugging.
- "health/micro-ui-react19" below is the React 19 app. `health/micro-ui` (legacy) pins 1.x / 0.2.x releases, which do not match the 2.0.0-dev line here.

## Packages and versions

| Package (`@egovernments/…`) | Source dir | Local | health react19 installs |
|---|---|---|---|
| digit-ui-components | UI-LIBRARIES/react/ui-components | 2.0.0-dev-87 | dev-85 |
| digit-ui-react-components | UI-LIBRARIES/react/react-components | 2.0.0-dev-23 | dev-23 |
| digit-ui-svg-components | UI-LIBRARIES/react/svg-components | 2.0.0-dev-14 | dev-14 |
| digit-ui-libraries | UI-LIBRARIES/react/libraries | 2.0.0-dev-18 | dev-17 |
| digit-ui-components-css | UI-LIBRARIES/react/css | 2.0.0-dev-18 | dev-16 |
| digit-ui-components-storybook | UI-LIBRARIES/react/storybook | 2.0.0-dev-01 | not used |
| digit-ui-module-core | Frontend-core/micro-ui/web/packages/modules/core | 2.0.0-dev-51 | dev-47 |
| digit-ui-module-workbench | …/packages/modules/workbench | 2.0.0-dev-33 | dev-30 |
| digit-ui-css | …/packages/css | 2.0.0-dev-10 | dev-08 (unpkg link) |

- Libraries depend on each other by **published** version too (no workspace across `react/*`). E.g. ui-components, react-components and storybook pin libraries dev-17 while local is dev-18.
- `DIGIT-UI-LIBRARIES/README.md` also mentions Flutter; this checkout has only `react/`.

## What each provides

### ui-components (the main design system; ~300 import lines in health)
Entry `src/index.js`. Under `src/`:
- `atoms/`: Button, TextInput, Dropdown, MultiSelectDropdown, PopUp, Toast, Table*, Stepper, SidePanel, SideNav, Timeline, TreeSelect, FileUpload, Loader, SVG, …
- `molecules/`: cards, FilterCard, SearchForm, ResultsDataTable, TableMolecule, TimelineMolecule, LandingPageWrapper, …
- `hoc/`: **FormComposerV2**, FormComposerStudio, FormComposerCitizen, **InboxSearchComposer** (+Context/Reducer), FieldComposer, FieldV1, ResultsTable, UploadFileComposer, `app-config-screen-builder/`
- `atoms-groups/`, `utils/`, `constants/` (colors, spacers, animations, images)
- React, router, i18next, react-query etc. are webpack externals.

### react-components (older library; ~44 import lines in health)
`src/{atoms,molecules,hoc,context}`, entry `src/index.js`. Has its own FormComposer, FormComposerV2, InboxSearchComposer(V2), ViewComposer, Table, etc. **Many names are duplicated with ui-components**: check which package the caller imports before editing.

### svg-components
`src/svg/*.js` icon components, exported from `src/index.js`.

### libraries (non-visual runtime, exposed as `window.Digit`)
- `src/index.js`: `initLibraries()` populates `window.Digit.*` (SessionStorage, Services, *Service, Hooks, Utils, ComponentRegistryService, …) and initialises i18n. Exports `initLibraries, Enums, Hooks, subFormRegistry, Request, Digit3Request`.
- `src/services/elements/` (MDMS, WorkFlow, HRMS, PGR, Localization, Access, …), `services/atoms/` (`Utils/Request`, `urls.js`, Storage, UploadServices), `services/molecules/`
- `src/hooks/`, `src/utils/`, `src/translations/`, `src/config/`
- Most code reaches it through `window.Digit`, not imports, so import counts understate usage.

### css (components-css)
`src/index.scss` is the entry; `src/digitv2/components/*V2.scss` styles the v2 components, `digitv2/typography.scss`, `src/pages/`, `theme-variables.css`, `tailwind.config.js`. Output `dist/index.css`.

### Frontend-core `micro-ui/web`
- Yarn workspace: `packages/css`, `packages/modules/core`, `packages/modules/workbench`.
- **core**: app shell. `src/Module.js` exports `DigitUI` and `initCoreComponents`; `src/App.js`; `pages/{citizen,employee}` (login, OTP, sign-up, home, …); `components/` (TopBarSideBar, Header, ChangeCity/Language, ErrorBoundaries); `redux/`; `hooks/`.
- **workbench**: MDMS / localisation / boundary management. `src/Module.js` exports `initWorkbenchComponents` (registers components, overrides hooks, sets `Customizations.commonUiConfig`) and `DigitJSONForm`; pages in `pages/employee/`; `configs/` (incl. `UICustomizations.js`); `utils/`.
- Host app: `src/index.js` (`enabledModules`, `initLibraries`, lazy `DigitUI`), `src/Customisations/`, `src/ComponentRegistry.js`, `src/globalConfig.js`, `public/index.html`.
- `builds/{core-ui,workbench-ui}`: per-variant `index.js`/`package.json` copied over by `docker/Dockerfile` (`BUILD_VARIANT` arg).
- Unlike health, this app **does** use its own local source: `webpack.common.js` aliases module-core, module-workbench and digit-ui-css to local `packages/**/dist`. The shared libraries still come from npm.

## How health react19 consumes all this
- `web/package.json`: exact-pinned npm versions (table above); workspaces are only health's `packages/css` and `packages/modules/*`.
- `webpack.common.js` aliases every `digit-ui-{libraries,components,react-components,svg-components,module-core,module-workbench}` to the top-level `node_modules` copy (dedupe), and health modules to their local `dist/main.js`. So rebuild health modules to see changes.
- Health modules declare their own egovernments deps (mostly components dev-85); keep them in step when bumping. `health-payments` uses `"*"` for react-components.
- CSS comes from **two places**: `public/index.html` links unpkg `digit-ui-css@2.0.0-dev-08`, `components-css@2.0.0-dev-16`, `health-css@1.0.71`; `src/index.js` also imports the local health css. The pinned unpkg health-css may mask or compete with local edits (*inferred*; check load order).
- `builds/*` variants and `docker/Dockerfile` swap in different `package.json`/`index.js`; a version bump must cover them too.

## Build, run, storybook
No root `package.json` in either tree; run per package. Commands are from `package.json` scripts and were **not executed** for this doc.

```bash
# each library: DIGIT-UI-LIBRARIES/react/{ui-components,react-components,svg-components,libraries,css}
yarn && yarn build          # -> dist/
yarn build:dev              # JS libs only
yarn start                  # webpack dev server (css: watch example)

# storybooks
cd DIGIT-UI-LIBRARIES/react/storybook && yarn && yarn storybook            # :6006
cd DIGIT-UI-LIBRARIES/react/react-components && yarn storybook             # :6006, legacy SB
cd DIGIT-UI-LIBRARIES/react/ui-components && yarn storybook                # script exists, no .storybook/ dir there

# core micro-ui
cd DIGIT-Frontend-core/micro-ui/web && yarn install
yarn build:packages && yarn start       # start-dev.js, port 3000, base path /workbench-ui/
yarn build                              # packages + production webpack

# health app
cd DIGIT-Frontend/health/micro-ui-react19/web && yarn && yarn start
```
- Central storybook (`react/storybook`): stories in `atoms/`, `molecules/`. It aliases ui-components to **local `src`**, so it is the quickest way to preview ui-components edits; svg-components, libraries and CSS come from its node_modules.
- Core dev proxy target: `REACT_APP_PROXY_URL` (health uses `REACT_APP_PROXY_API`).
- The core `docker/Dockerfile` runs `./install-deps.sh`, which does not exist anywhere in `DIGIT-Frontend-core`; that Docker build would likely fail (*inferred*). It also runs `yarn build:webpack`, which is not a script in `micro-ui/web/package.json`.

## Publishing (do not run without explicit approval)
- **Trap:** several libraries have `prepare` / `prepublish` scripts that build automatically.
- `Frontend-core/micro-ui/web/publish.sh` and `packages/publish.sh` run `npm publish` to the public registry under a dist-tag. css/ui-components also have `publish:*` and `deploy` scripts.

## Where to change X

| X | Library source (needs publish to reach health) | Health-side option (takes effect locally) |
|---|---|---|
| Button, input, dropdown, popup, table look | ui-components/src/atoms + css/src/digitv2/components | health `packages/css` |
| Form rendering | ui-components/src/hoc/FormComposerV2.js (or react-components/src/hoc) | configs passed by the health module |
| Inbox/search screens | ui-components/src/hoc/InboxSearchComposer*.js | module config + UICustomizations |
| Icons | svg-components/src/svg + index.js; ui-components/src/atoms/SVG.js | |
| API calls, hooks, storage, i18n | libraries/src/{services,hooks,translations} | override via `window.Digit.*` |
| Login, home, sidebar, header | Frontend-core core/src/{pages,components} | ComponentRegistryService override (*inferred*; works only where core looks the component up) |
| MDMS/localisation/boundary screens | Frontend-core workbench/src | `Digit.Customizations` |
| Health business screens | not here | health/micro-ui-react19/web/packages/modules/* |
| Runtime tenant/context config | core `web/src/globalConfig.js`, `public/index.html` | health equivalents |

## Git state (at time of writing)
- History for both directories is one commit, "Replace bootstrap script with full source snapshot", so upstream history and authorship are not recoverable here.
- One uncommitted local change in these trees: `DIGIT-Frontend-core/micro-ui/web/public/index.html` changes the global-config script src for local dev. Do not commit casually.
- Related uncommitted changes in health react19: `public/index.html` (same change), `builds/*/public/index.html`, `src/globalConfig.js`, `start-dev.js` (raises Node heap to 6 GB because the dev server ran out of memory). Treat as local dev setup.

## Other references
- `DIGIT-UI-LIBRARIES/react/CLAUDE_UNDERSTANDING_DOCUMENT.md` and `react/ACCESSIBILITY_AUDIT.md`, `ui-components/ACCESSIBILITY.md` exist; not verified against code here.
