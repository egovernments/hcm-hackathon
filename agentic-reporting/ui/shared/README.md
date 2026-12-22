# Shared design foundations

`tokens.css` gives every UI the same colours, type, spacing and statuses. Rival layouts are welcome; rival meanings for "Low" are not.

## Start

1. Serve this folder from your own server as `/shared/` (read it in place; don't copy it, it may still change).
2. `<link rel="stylesheet" href="/shared/tokens.css">` before your own CSS.
3. `<html lang="en" data-theme="ministry">`. Switch by changing the attribute; remember the choice in `localStorage`.

See everything at once: open `preview.html` (`#field`, `#ministry` or `#night` picks the theme).

## Themes

| `data-theme` | For | Character |
|---|---|---|
| `field` | Phone or laptop in bright light | White, pure black, hi-vis-vest yellow buttons, heavier borders, larger text and 48px controls |
| `ministry` (default) | Office and print | White sheets on pale ledger green, register-cover green, serif headings |
| `night` | Operations room | Deep blue-slate, lamp-amber buttons |
| `digit` | Everyone who uses the HCM console | DIGIT's orange, dark blue and grey page, Roboto, white rounded cards |

**`digit` is what every screen should move to.** `ministry` stays the fallback only so unfinished screens don't change by surprise. Set `data-theme="digit"` and also load `digit.css` (`dg-` classes: top bar, side menu, breadcrumb, card, button, field, table, tag, stepper, toast and more).

Exports should use `digit` too once the screens do. `tokens.json` has the colours as plain hex for PDF, Word and Excel.

## Use names by job, never raw hex

- **Page:** `--bg`, `--surface`, `--surface-2` (table heads, side panels), `--surface-sunk`
- **Text:** `--text`, `--text-2`, `--text-muted`, `--link`
- **Lines:** `--border` (quiet), `--border-control` (inputs, buttons), `--border-w`
- **Main button:** `--primary`, `--primary-hover`, `--primary-text`, `--primary-border`. One per screen. In `field` it is yellow, so never use `--primary` as a text or link colour. In `digit` it is orange and means "press this": never use it for a status or a warning.
- **States:** `--selected`, `--selected-text`, `--selected-border`, `--disabled-bg`, `--disabled-text`, `--focus-ring`; messages: `--ok-*`, `--info-*`, `--warn-*`, `--error-*`, `--stale-*` (each `-text` and `-bg`)
- **Type:** `--font-sans`, `--font-serif`, `--font-head` + `--head-weight` (headings), `--font-code` (SQL only); `--text-xs` to `--text-2xl`, `--text-figure`; `--leading`, `--leading-tight`, `--measure`
- **Space and shape:** `--space-1` (4px) to `--space-8` (64px); `--radius-control`, `--radius-panel`, `--radius-pill`; `--shadow-pop` for things that float, not for panels
- **Controls:** `min-height: var(--control-h)`; `:focus-visible { outline: none; box-shadow: var(--focus-ring) }`

## Statuses

```html
<span class="status" data-status="LOW">Low</span>
```

| `data-status` | Shape | For Excel, SMS, text | Means |
|---|---|---|---|
| `LOW` | Triangle pointing down | ▼ | Under 70% of target |
| `MODERATE` | Half circle | ◐ | 70% up to the "high" line (**line not agreed yet**) |
| `HIGH` | Full circle, blue | ● | At or above the "high" line |
| `NO TARGET` | Dashed ring | ◌ | Work was recorded, but no target was set, so no percentage |
| `LOW ACTIVITY` | Ring with a dot | ⊙ | Under 10 records: too few for a fair percentage |
| `NOT REPORTED` | Cross on a solid block | ✕ | Nothing received. Not the same as zero |

- Always show the word. In a chart or map, use `.status-shape` with the same `data-status`, plus a legend.
- "High" is blue, not green: red against green is the pair colour-blind readers most often confuse.
- The last three are not "bad coverage". Never sort them in with Low, and never show 0% for them.
- Check in this order: not reported, low activity, no target, then the percentage.

Honesty labels: `<span class="tag" data-tag="simulated">Simulated</span>`, also `coming`, `planned`, `draft`, `stale`.

## Charts

- Series: `--chart-1` to `--chart-6`, **in order**. The order is what keeps neighbours apart for colour-blind readers. A seventh becomes "Other" (`--chart-other`).
- One series: `--chart-1` only. Don't colour each bar.
- Give a thing one colour and keep it when filters change.
- Amounts on a map or grid: `--seq-1` (little) to `--seq-5` (much). Above or below a middle: `--div-low`, `--div-mid`, `--div-high`.
- Target line: `--chart-target`, dashed, labelled "Target". Grid `--chart-grid`; labels `--chart-axis`.
- Never use status colours for series, or series colours for status. One vertical axis per chart. Label lines directly, and offer the table.
- Maps and scatter plots: at most three colours, plus labels. The palette is only checked for neighbours in order.

## House style

- Lead with the answer in a sentence, then the evidence. Panels are for grouping, not for every number.
- No gradients, glows, emoji icons, spaced capitals above headings or monospace labels.
- Numbers: `.num` in tables (aligned digits, right side), thousands separators, and the count behind every percentage: "73% (29 of 40)".
- Every number is one step from "How is this counted?".
- Exact wording for each situation: `../../docs/ux/JOURNEY.md`.

## Fonts

Self-hosted in `fonts/`. The `digit` theme uses Roboto and Roboto Condensed (page titles only), as DIGIT does; Roboto lacks the Hausa letters, so Fira Sans fills them in. The others use Fira Sans (drawn for small phone screens) and Charis SIL (drawn to stay readable in poor print). All are under the SIL Open Font Licence and include accents for French and Portuguese and the hooked letters of Hausa. Browsers load the extra-letter files only when needed.

## Check

`node check-contrast.mjs` fails if text drops below 4.5:1, marks or control edges below 3:1, or if Low, Moderate and High (or neighbouring chart colours) come too close under three simulated kinds of colour blindness. It also rewrites `tokens.json`. Quiet `--border` lines are decoration and not checked.

## Date and place pickers

`pickers.js` holds two custom elements for plain HTML, Preact and React 19. They need only `tokens.css`. Try them in `pickers.html`.

```jsx
import "../../shared/pickers.js";
<date-range label="Which days?" days={days} choices={choices} value={{ from, to }} onrangechange={(e) => setRange(e.detail)} />
<place-picker label="Which places?" places={places} value={ids} onplacechange={(e) => setPlaces(e.detail.ids)} />
```

- **`days`**: every day that has data, `"2026-07-30"` or `{date, group: "Cycle 2", note: "day 1"}`. Only these days can be picked.
- **`choices`**: `[{label, from, to}]`. "All days" is always added first. A choice with no data isn't shown. Cycle and mop-up dates come from the data's owner; the control doesn't guess them.
- **`value`**: both days included. Leave it out for all days.
- **`rangechange`**: `{from, to, until, label, days, idle, all}`. **Send `until`, not `to`, to the data service**: its own `to` is not included, so `to` would lose the last day. Nothing fires while the first day is after the last.
- **`places`**: `[{id, name, parent}]`. Ticking a place includes everything inside it, so `ids` holds only the highest place ticked. An empty list means all places.
- **`words`**: your own texts, for another language. The defaults are at the top of `pickers.js`.
