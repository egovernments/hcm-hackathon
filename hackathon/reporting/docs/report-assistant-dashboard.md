# Report Assistant in the HCM dashboard

The prototype's screens, now part of the `health-dss` module of the React 19 dashboard
(`DIGIT-Frontend/health/micro-ui-react19/web`). **All reports, figures and history are made up** until
the APIs are ready.

## Where it is

- Route: `/<context>/employee/dss/report-assistant`, reached from the **Report Assistant** button on the campaign reports page. The campaign is carried over in the address.
- The tenant is the signed-in user's; only the campaign is chosen. To ask for another tenant's reports (a demo only), add `REPORT_TENANT_ID` to the deployment's global config. The server must still allow that user to see it.

## How the code is split (`packages/modules/health-dss/src`)

| Folder | Holds |
|---|---|
| `pages/employee/ReportAssistant` | The page: campaign, the two tabs, download, schedule and templates. |
| `components/ReportAssistant` | Table, catalogue, chat button, assistant window, preview, delivery and styles. |
| `hooks/reportAssistant` | The report list and the conversation state. |
| `services/reportAssistant` | Sample data, the stand-in conversation and sample files, with tests. |
| `configs/reportAssistant` | Translation keys and English and French wording. |

## Connecting the APIs

Replace `services/reportAssistant/mockData.js` and `mockConversation.js`, and call the server from the
two hooks. The components take their data as props.

## Languages

Every text of the assistant is a key (`HCM_RA_…`). `en.json` and `fr.json` ship with the screen; a
message with the same key from HCM's localisation service wins. To offer French on a real site, the
tenant must have French enabled, and HCM's own labels (header, breadcrumb) need French messages in the
localisation service. **The French wording needs checking by a French speaker.**

## Run it locally

From `DIGIT-Frontend/health/micro-ui-react19/web`, with the sandbox address from your team's hub page:

```bash
yarn install --ignore-engines
npm run build:packages
REACT_APP_PROXY_API=<sandbox> \
REACT_APP_GLOBAL=<sandbox>/hcm-assets/globalConfigsWorkbenchDemo.js \
npx webpack serve --config webpack.dev.js --port 3000
```

Open `http://localhost:3000/workbench-ui/employee`, sign in with a sandbox user, then go to
`/dss/report-assistant`. After changing the module, run `npm run build` in `packages/modules/health-dss`.

## Tests

CI does not build or test this module yet. The sample services have tests, run from the repository root
with the prototype's Vitest:

```bash
hackathon/reporting/frontend/node_modules/.bin/vitest run --root DIGIT-Frontend/health/micro-ui-react19/web/packages/modules/health-dss/src/services/reportAssistant
```

## Not done yet

- Real APIs, saved history and templates, and real scheduling (nothing survives a reload).
- A check of who may see which report.
- The "what's happening now" insights panel (waiting for its API).

## Report service

Set `REPORT_SERVICE_URL` in the global configuration to the base address of the report service,
or to a path the web server forwards to it (the service sends no CORS headers). The screen then
takes campaigns, areas, templates, preview, creation, history, cancel and download from the
service. Schedules, chat and notifications are hidden until the service offers them. Without the
setting the whole screen uses sample data.
