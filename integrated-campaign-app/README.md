# Integrated campaign app

One screen for a field worker who delivers several health tasks (for example Malaria, Polio and Vitamin A)
in one boundary. After sign-in it shows only the tasks configured for that worker's boundary, only while
their dates are open. A household is registered once and every open task is delivered in the same visit.

## Run it

```bash
npm install
npm run dev        # http://localhost:5180, demo data, no backend needed
```

Pick a demo worker on the sign-in page. The date field at the top shows the app as on another day.
Demo records live in memory and are gone when the server stops.

| Worker | Boundary | Tasks |
|---|---|---|
| Asha | Amani | Malaria, Polio |
| Brian | Baraka | Vitamin A (Polio has ended) |
| Chipo | Chanza | Malaria, Polio, Vitamin A |
| Daudi | Dunga | Malaria |
| Esther | Elimu | Malaria (Vitamin A starts in 5 days) |
| Farida | Amani and Baraka | chooses a boundary first |
| Grace | all five | switches with the Boundary list at the top |

Against a DIGIT environment (not tried yet, see Limits):

```bash
DIGIT_HOST=https://your-environment VITE_TENANT_ID=your-tenant npm run dev
```

## Where the tasks come from

1. The campaign is created with `additionalDetails.integratedCampaign`. The format is in
   `health-campaign-services/health-services/project-factory/INTEGRATED_CAMPAIGNS.md`;
   `mock/campaign.js` is a full example.
2. project-factory writes each boundary's subset to its project, in `additionalDetails.integratedTasks`.
3. This app signs in, finds the worker's projects through project staff, and reads `integratedTasks`.
   A project without it (an ordinary campaign) shows its single project type.

The demo server builds its projects with project-factory's own `integratedCampaignUtils.ts`.

## Files

| Path | Role |
|---|---|
| `src/domain.js` | Rules only: tasks of a boundary, dates, eligibility, doses. Tested in `test/` |
| `src/api.js` | Calls to the DIGIT services |
| `src/App.jsx`, `src/screens/`, `src/ui.jsx` | Screens |
| `mock/campaign.js`, `mock/server.js` | Demo campaign, and the server that answers instead of DIGIT |

## What is saved

| Step | Service call |
|---|---|
| Register | `household`, `individual`, `household/member`, `project/beneficiary` create, once per person |
| Deliver | one `project/task` create per person and campaign task, with `integratedTaskCode`, `cycleIndex`, `doseIndex` and `deliveryStrategy` in `additionalFields` |

## Checks

```bash
npm run lint
npm test           # rules: boundary subset, dates, eligibility, doses
npm run build
npm run e2e        # drives the running demo in Chrome; restart `npm run dev` before each run
```

## Limits

- A demo of the idea, not a second field app: works online only. The Flutter field app is offline-first and
  reads the same boundary's tasks from `additionalDetails.interventions`.
- Do not use both apps on one project. They tag deliveries differently (`integratedTaskCode` here,
  `interventionCode` there), so each would offer again what the other has given.
- Every task is per person. Tasks per household (bed nets) show "Cannot check here"; the field app delivers them.
- Has only been run against the demo server.
- English only; texts are not in the localization service.
