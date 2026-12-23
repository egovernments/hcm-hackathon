# Design system

Roadmap unit M-12. **Proposed, waiting for approval. No page is moved to it before that.**

It takes what the supervisor screen already does, since that look was agreed, and fixes one form for each thing the
pages do in several ways today (see `HACKATHON_UI_AUDIT.md`). It will live in one file, `mock/ui.css`, loaded by
every page.

## Colour

eGov palette. Names are the ones the pages already use.

| Token | Value | Used for |
|---|---|---|
| `--ink` | `#1A2550` | text, dark buttons |
| `--muted` | `#4A5578` | secondary text |
| `--brand` | `#283A7B` | links, the active item, progress bars |
| `--brand-soft` | `#E1E8F7` | information notice, selected row |
| `--accent` | `#F58522` | one call to action per page, the mark on a changed figure; never a background for text blocks |
| `--line` | `#D3DAE6` | borders and dividers |
| `--sunk` | `#E8ECF2` | page background |
| `--surface` | `#FFFFFF` | panels |

Status, each with a fill, a soft background and a text colour that passes contrast on white and on its soft
background. A status is never shown by colour alone: it always has a word or an icon.

| Status | Fill | Soft | Text |
|---|---|---|---|
| Good | `#0AAC23` | `#E3F5E6` | `#0A6B1A` |
| Medium, to look at | `#FBB315` | `#FEF3D9` | `#7A5200` |
| Serious | `#F18A59` | `#FDEDE5` | `#9A4A1C` |
| High, critical | `#DC3C3D` | `#FAE3E3` | `#B92B2C` |

## Type

DM Sans only. Six sizes, no half pixels. Weights 400, 600, 700.

| Token | Size / line | Weight | Used for |
|---|---|---|---|
| `--t-title` | 26 / 32 | 700 | page title, one per page |
| `--t-head` | 18 / 24 | 700 | panel heading |
| `--t-figure` | 22 / 26 | 700 | a key figure |
| `--t-body` | 14 / 21 | 400 | body, table cells, buttons, form fields |
| `--t-small` | 13 / 18 | 400 | secondary lines, table headings (600) |
| `--t-tiny` | 12 / 16 | 600 | pills, tags |

Numbers in tables use tabular figures and align right.

## Space and shape

- Spacing steps: 4, 8, 12, 16, 24, 32 px.
- Radius: 8 px for fields and buttons, 12 px for panels and cards, fully round for pills. Nothing else.
- One shadow, on panels only: `0 1px 2px rgba(26,37,80,.06)`.
- Content width up to 1320 px; the left menu is 212 px.

## Components, one form each

| Component | Form |
|---|---|
| Page frame | left menu (campaign days, then the other pages); top line with the campaign, the health facility area and the notices; then the page title. Administrator pages: their short navigation in the same top line, no day menu |
| Panel | white, 12 px radius, 1 px line, 16 to 24 px padding; a heading row with at most one action on the right |
| Button | 36 px high, 8 px radius, 14 px text. Primary: ink background, white text. Secondary: white with a line. Quiet: text only. The orange button is used once per page, for the action that ends the page's job (confirm the plan) |
| Decision button | as on the supervisor screen today: the suggested action dark and full width, the others as chips. Unchanged |
| Pill | 12 px text, fully round, soft background with the status text colour. One size |
| Figure with label | the figure in `--t-figure`, the label in `--t-small` to its right or below; one form for "Where the campaign stands", the readiness tiles and the team cards |
| Table | headings 13 px, 600, muted; rows 14 px with a line between; numbers right-aligned; on a narrow screen the table scrolls inside its panel |
| Progress bar | 8 px high, round, brand fill on the sunk colour; status colour only when the bar shows a status |
| Notice | one box with an icon, a line of text and at most one action; four states (information, to look at, serious, done); can be closed and then sits in the notices list |
| Form field | 36 px high, 8 px radius, 14 px text, a visible label |
| Toggle | as on Rules today |
| Empty state | one line saying what is not there yet and, where there is one, the action that fills it |
| Focus | 2 px brand ring with a 2 px gap, on every control |

## Rules of use

- One page title, one orange button, one thing in the top line per kind.
- Wording stays as agreed: sentence case, plain verbs, the same name for the same thing on every page.
- A page is moved to the system in one commit, and the screenshot comparison must show no change on the other pages.
- The supervisor screen keeps its layout. It changes in three ways only: the type scale above, the drawn browser
  window and the prototype text around it go, and the status text colours get the darker values.
