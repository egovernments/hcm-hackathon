# Privacy and security: the Shared Health Campaign Calendar website

What the website (`shared-health-campaign-calendar/frontend`) collects, where it goes, and what it does to
keep personal data out of places it should not be. Each point names the code that does it, so it can be
checked. The calendar service (`../Backend`) has its own rules for what it stores.

## Who sees what

| Person | What they give the site | Where it goes |
|---|---|---|
| Public visitor | Nothing. Browsing the calendar needs no account. | Campaign searches go to the calendar service (`src/services/calendarApi.js`). |
| Visitor who follows a country | Their email address. | Only to the calendar service (`POST /v1/subscriptions/_subscribe`), which emails a link to confirm before anything else is sent. |
| Partner who signs in | Their Google account, through Google's own sign-in button. | Google's ID token is sent once to the calendar service (`POST /v1/auth/google`) and then dropped. |

## Analytics (Google Analytics 4)

Off unless the deployment sets `GA_MEASUREMENT_ID`. When it is set:

- **Consent first.** With `TELEMETRY_REQUIRE_CONSENT`, nothing loads until the person accepts in the banner
  (`src/components/ConsentBanner.js`). Until then Google's script is not on the page, so no request reaches
  Google and no `_ga` cookie is set (`src/telemetry/providers/ga4.js`). Withdrawing consent later switches
  analytics storage off and removes the `_ga`, `_gid` and `_gat` cookies. The choice can be changed at any
  time on the Privacy page (`/privacy`).
- **No advertising.** Advertising storage, ad personalisation and Google signals are switched off.
- **Only listed events, only listed fields.** Every event and each of its parameters is declared in
  `src/telemetry/events.js`. Anything else is dropped before sending (`src/telemetry/sanitize.js`).
- **No email addresses, ever.** Any value that looks like an email address is removed, even in an allowed
  field. Following a country records only that it happened (`scope: "area"`), never the address. A test
  checks this (`src/features/calendar-view/DetailsPanel.test.js`).
- **No search text in page addresses.** Page views are sent without the query string or `#` part.

## What the browser keeps

| Key | Storage | Holds | Cleared |
|---|---|---|---|
| `shcc.telemetry.consent` | localStorage | The analytics choice: granted or denied. | When the person changes it on the Privacy page. |
| `shcc-partner-token` | sessionStorage | The calendar service's own sign-in token (valid 12 hours). Never Google's token. | When the tab closes, on Sign out, or when the service answers 401. |

Nothing else is stored, and the site sets no cookies of its own.

## Data in the code

- **Synthetic data only.** The sample campaigns (`src/features/calendar-view/sampleData.js`) use made-up
  organisations; a test checks that (`data.test.js`). Tests use invented names and made-up email addresses.
- **No secrets in the repository.** The site needs none to build. Deployment settings (service address,
  HCM Console address, Google client id, analytics id) are read at run time from `public/globalConfigs.js`,
  and none of them is a secret: a Google OAuth client id and a GA4 measurement id are public by design.
- **No hard-coded environment addresses.** Service and console addresses come from configuration
  (`src/config/appConfig.js`).

## Checks that run

- **Before every push**: `yarn lint`, `yarn test` (the unit tests, with coverage thresholds) and
  `yarn build` (a production build).
- **Secret and library scans** (the `security` job in `.github/workflows/shared-calendar-ci.yml`): gitleaks
  fails the build if a key or password is committed anywhere in the calendar's code; osv-scanner reports
  libraries with known security issues in `yarn.lock` (report only for now: the older DIGIT libraries need
  their own upgrade).
- **Tests for the rules above**: telemetry sanitising, consent, cookie removal and sign-in handling
  (`src/telemetry/*.test.js`, `src/features/console/session.test.js`).

## Reporting a problem

If you find personal data where it should not be, or a security problem, do not open a public issue.
Tell the team directly through the hackathon's private channel, and include the page and steps to reproduce.
