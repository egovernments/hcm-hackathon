# Privacy and security: the Shared Health Campaign Calendar website

What the website (`shared-health-campaign-calendar/frontend`) collects, where it goes, and what it does to
keep personal data out of places it should not be. Each point names the code that does it, so it can be
checked. The calendar service (`../Backend`) has its own rules for what it stores.

## Who sees what

| Person | What they give the site | Where it goes |
|---|---|---|
| Public visitor | Nothing. Browsing the calendar needs no account. | Campaign searches go to the calendar service (`src/services/calendarApi.js`). |
| Visitor who follows a country | Their email address. | Only to the calendar service (`POST /v1/subscriptions/_subscribe`), which emails a link to confirm before anything else is sent. |
| Partner who signs in | Their Google account, on Google's own sign-in page (`src/features/console/googleSignIn.js`). The site never sees their Google password. | Google sends the person back with an ID token in the address's `#` part, which never reaches any server. The site takes it out of the address at once, sends it once to the calendar service (`POST /v1/auth/google`) and then drops it. |
| Partner who sends a message about an overlap | Their name, email address, organisation, the campaign they are adding (name, type and dates, and the boundaries both share) and a note, if they write one. | To the calendar service (`POST /v1/clash/_message`), which emails it to the owner of the other campaign. Only after the partner ticks both agreements in the popup (`src/features/console/OverlapPopup.js`); the service checks them again. The owner's email address is never shown to the partner. |
| Partner who adds a logo | Their organisation's logo. | To the calendar service (`POST /v1/auth/me`). It is public: anyone can see it with that partner's campaigns. |

## Analytics (Google Tag Manager and Google Analytics 4)

Off unless the deployment sets `GTM_CONTAINER_ID` (a Tag Manager container whose Google Analytics tag
counts the visits) or `GA_MEASUREMENT_ID` (Google Analytics directly). When one is set:

- **On for every visitor by default.** With `TELEMETRY_REQUIRE_CONSENT: false` (the default) Google's
  script loads on the first page and sets the `_ga` cookies. No banner is shown, and the Privacy page
  (`/privacy`) says that analytics is used. Some places, for example the EU and the UK, require consent
  before analytics cookies; set `TELEMETRY_REQUIRE_CONSENT: true` there.
- **Consent first, when switched on.** With `TELEMETRY_REQUIRE_CONSENT: true`, nothing loads until the person
  accepts in the banner (`src/components/ConsentBanner.js`). Until then Google's script is not on the page,
  so no request reaches Google and no `_ga` cookie is set (`src/telemetry/providers/gtm.js`, `ga4.js`).
  Withdrawing consent later switches analytics storage off and removes the `_ga`, `_gid` and `_gat`
  cookies. The choice can be changed at any time on the Privacy page.
- **No advertising.** Advertising storage, ad personalisation and Google signals are switched off.
- **Only listed events, only listed fields.** Every event and each of its parameters is declared in
  `src/telemetry/events.js`. Anything else is dropped before sending (`src/telemetry/sanitize.js`).
- **No email addresses, ever.** Any value that looks like an email address is removed, even in an allowed
  field. Following a country records only that it happened (`scope: "area"`), never the address. A test
  checks this (`src/features/calendar-view/DetailsPanel.test.js`).
- **No search text in page addresses.** Google's tag counts page views from the page address. The site puts
  no search text, names or emails in its addresses, so none reach Google that way.

## What the browser keeps

| Key | Storage | Holds | Cleared |
|---|---|---|---|
| `shcc.telemetry.consent` | localStorage | The analytics choice: granted or denied. Only when consent is required. | When the person changes it on the Privacy page. |
| `_ga`, `_ga_*` | Cookies (set by Google Analytics) | Google Analytics' anonymous visitor and session ids. | After Google's expiry (up to two years), or when consent is withdrawn. |
| `shcc-partner-token` | sessionStorage | The calendar service's own sign-in token (valid 12 hours). Never Google's token. | When the tab closes, on Sign out, or when the service answers 401. |
| `shcc-following` | localStorage | The names of the places followed from a campaign's Follow, so it reads "Following". Never the email address. | When the person presses Following, or clears the site's data. |
| `shcc-prev` | sessionStorage | The address of the page visited before this one, so Back can return there. | When the tab closes. |
| `shcc-google-sign-in` | sessionStorage | While the person is on Google's sign-in page: two random values (state and nonce) that prove Google's answer is for this request, and the page to open afterwards. | As soon as the person comes back from Google, or when the tab closes. |
| `shcc-add-draft` | sessionStorage | The campaign someone has started to add (dates, disease, type and any other details they typed), so it is still there after signing in. | When the campaign is on the calendar, or when the tab closes. |
| `shcc-profile-<partner id>` | localStorage | What a partner chose at sign-up that the service does not keep: the name to call them by, language, country, and when they last chose "Mark All as Read". | When the person clears the site's data. |
| `shcc-language` | localStorage | The language chosen for the site (en, fr, pt or sw). | When the person clears the site's data. |

Nothing else is stored. The site sets no cookies of its own; the `_ga` cookies come from Google Analytics.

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
