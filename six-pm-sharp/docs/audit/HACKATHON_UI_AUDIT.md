# UI/UX audit

Roadmap units M-10 and M-11. Taken on 23 December 2026 from commit `bae1772`, on the demonstration campaign.

## How it was measured

`tests/browser/shots.js take <base> <dir>` opens nine pages at 1400 px and 390 px, and at 1400 px inside the console
frame: 27 pictures. For each page it also records the computed styles of what is visible: text colours,
backgrounds, type sizes, weights, corner radii, and every form of button and pill. Two runs on an unchanged service
differ by at most 0.31% of a picture, so the comparison can be used as a regression check with a limit of 0.5%.

Nothing was changed on any page for this audit.

## What the pages use today

| | Supervisor screen (3 views) | Day 0 plan | Team plans | Rules | Rule sets | Campaigns |
|---|---|---|---|---|---|---|
| Typeface | DM Sans | DM Sans | DM Sans | DM Sans | DM Sans | DM Sans |
| Type sizes in use | 18 to 21 | 8 | 8 | 10 | 7 | 5 |
| Body text size | 12.5 and 13 px | 15 px | 12.5 px | 13 px | 13 px | 15 px |
| Page title | 22 px | 30 px | 27 px | 30 px | 30 px | 30 px |
| Corner radii in use | 13 to 14 | 5 | 4 to 5 | 4 | 5 | 4 |
| Background colours | 20 to 25 | 8 | 3 to 4 | 8 | 7 | 5 |
| Forms of button | 13 to 22 | 0 | 0 | 2 | 6 | 1 |
| Pill text size | 11.5 px | 15 px | none | 15 and 22.5 px | 15 px | 15 px |
| Page background | grey | grey | white | grey | grey | grey |
| Left menu | yes | yes | yes | yes | no | no |
| Own stylesheet | in the page | in the page | in the page | in the page | in the page | in the page |

Across the product: one typeface, 11 text colours, 31 background colours, more than 20 type sizes including
half-pixel sizes (12.5, 13.5, 14.5, 17.55, 22.5) and browser defaults (13.33 px on form fields), and 19 forms of
button.

The colour names are already shared by every page (`--ink`, `--brand`, `--accent`, `--line`, …). Two values differ
between the supervisor screen and the other pages for the same name: `--ok` (`#0AAC23` and `#0A8A1E`) and `--high`
(`#DC3C3D` and `#B92B2C`). The brighter pair does not have enough contrast as text on white.

## Findings

Severity: **A** a judge sees it in the demo; **B** inconsistent but not confusing; **C** polish.

| ID | Sev. | Page | Finding | Proposed fix | Roadmap |
|---|---|---|---|---|---|
| U-01 | A | Supervisor screen, outside the console | The page still carries the prototype around the working screen: a "Web console: … the phone screens below are still a mock" label, a prototype title, twelve phone screens with sample figures, and a "What changed in this redesign" essay. Inside the console they are hidden. | Show only the working screen at the service's address too; move the phone screens to their own page, linked from the README | M-30 |
| U-02 | A | Supervisor screen | The screen sits inside a drawn browser window with a narrower inner width, so tables and cards are tighter than on every other page | Drop the drawn window; the screen uses the page width like the other pages | M-30 |
| U-03 | A | All | Three body text sizes (12.5, 13, 15 px) and three page-title sizes (22, 27, 30 px). The supervisor screen reads visibly smaller than the pages around it | One scale, see the design system | M-20, M-30 to M-35 |
| U-04 | A | Rule sets, Campaigns | No left menu and no campaign line; from the supervisor's pages they look like another product | For the administrator they keep their own short navigation (as decided), in the shared frame's style | M-21, M-35 |
| U-05 | A | Team plans, Morning meeting | White page background; every other page is grey with white panels | Shared page background | M-32 |
| U-06 | B | All | Pills are 11.5 px on the supervisor screen and 15 px elsewhere; a 22.5 px pill on Rules ("0 new") | One pill, two sizes at most | M-20 |
| U-07 | B | All | 19 forms of button: heights 25 to 70 px, radii 0, 8, 9, 10, 12, 13 px and fully round | Three buttons: primary, secondary, quiet; one height, one radius; plus the decision button, which stays | M-20 |
| U-08 | B | Day 0, Rules | A breadcrumb line above the title repeats the left menu; the supervisor screen and Team plans have none | Remove the breadcrumb where the menu is shown (also B-10) | M-21 |
| U-09 | B | Day 0 | Readiness tiles put the figure small and the label below; the supervisor screen's "Where the campaign stands" puts figures large on the left | One figure-and-label form | M-22, M-33 |
| U-10 | B | Rules | Each rule lists its actions as a plain bulleted list; thresholds sit far to the right with "from the AZT set" repeated under every field | Actions as quiet chips; the origin said once per rule | M-34 |
| U-11 | B | Rule sets, Campaigns | Wider than a phone screen at 390 px (B-15) | Tables scroll inside their panel | M-35 |
| U-12 | B | Supervisor screen | `--ok` and `--high` are brighter here than on the other pages and fail contrast as small text on white | The darker pair everywhere for text; the bright pair only for fills | M-20 |
| U-13 | B | Team plans | "Not sent yet" pill is grey with a square corner; other pills are round and coloured by state | The shared pill | M-32 |
| U-14 | B | All | Notices come in four forms: blue strip, orange-edged box, yellow box, grey strip with a link | One notice with four states (information, warning, serious, done) | M-22 |
| U-15 | C | Campaigns | "figures not hand-checked" and "main" read as internal notes | "Not verified" with a title text; "Demonstration campaign" | M-35 |
| U-16 | C | Supervisor screen | Day summary and campaign summary keep the look from before the redesign (B-12) | Shared panels and figures | M-31 |
| U-17 | C | All | Keyboard focus is the browser default and is hard to see on the dark buttons | One visible focus ring | M-20 |
| U-18 | C | All | No shared empty state: "No alert yet today.", "Nothing raised yet", blank panels | One empty state: a line of text and, where there is one, the action that fills it | M-22 |

## What is already consistent and stays

- One typeface, DM Sans, and the eGov colours.
- The left menu with the days, on the four pages that have it.
- The decision cards, the plan table and the notices list on the supervisor screen: agreed with Hari, not changed.
- Wording: sentence case, plain verbs, no step numbers.
