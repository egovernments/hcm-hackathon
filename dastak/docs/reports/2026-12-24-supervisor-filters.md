# Supervisor page: filters, campaign days, grouped dots (#315)

## What changed
- Critical, Flagged and Passed are toggle filters for the Map dots and Live
  cards. All on by default; an off filter is dashed, struck through and marked
  "off". The choice is kept between Live and Map.
- The date picker is now Live plus Day 1 to Day 6 (22 to 27 Dec 2026), from
  `campaign.cycle` in `config/tenants/kb.json`. It drives the Map, the Live
  list and the revisit list.
- Doors within 6 m (`map.groupWithinM`) are one dot with a count, coloured by
  the worst door. Tapping it fans them out; each has its own card.
- The map card is sized to the screen and scrolls on a phone.

- The map heading and revisit list name the picked day ("Live · 24 Dec",
  "Day 2 · 23 Dec"), not the raw date.
- Live has a Rules panel: each rule, its threshold from config, red or orange,
  and its source. Beside the visits on a wide screen, collapsed on a phone.
- The interview source is written without the person's name: the repo is
  public.
- The WHO sources were not checked against the guide.

## Checked
- Lint, typecheck and `npm test` pass (offline).
- The page was driven in headless Chrome at 390 px wide with synthetic visits:
  filters, day switching, fan open and close, Enter key, "Show on map".
- Not tried on a physical phone or on the deployed sandbox.

## Worth knowing
- Filters do not change the revisit list: it is the text sent to the team.
- Live lists flagged visits only, so the Passed filter changes the Map only.
- `visits_too_close` flags doors under 10 m apart, so a grouped dot is almost
  never green.
- Only door dots needed grouping: the cached building footprints have none
  stacked on or inside another. The live Overpass copy was not checked.
- The web change is one commit: the three features share the same redraw code.
