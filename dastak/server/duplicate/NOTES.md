# server/duplicate

"Have we already served this door?" Answers a `DuplicateCheckRequest` with a
`DuplicateCheckResponse` and a line for the earphone, before the worker starts
talking.

The rule: a household already served within `duplicateRadiusM` (30 m for `kb`)
is a `possible_match`, never an automatic reject. The worker decides by saying
`same` or `new` — the check informs them, it does not block them.

## How to run

Nothing to run yet.

## How to test

Intended: synthetic households at known offsets (5 m, 25 m, 35 m, 200 m) from
a point, asserting the boundary behaviour, plus GPS accuracy worse than the
radius, where the honest answer is "possible match" rather than "clear".

## Status

Empty. The SQL for the 30 m query is drafted in `specs/SUMMARY.md`.

## Known issues

- Phone GPS accuracy at a doorway is often worse than 30 m, which can make
  every door a possible match. The doorway frame is in the contract to help
  disambiguate, but how it is used is not designed yet.
- Depends on the unresolved question of whether `DATABASE_URL` sees records
  written during the event (see `server/db/NOTES.md`). Doors served earlier
  the same day may be invisible to a Postgres-only check.
- Must fail open: if the database is unreachable, return `clear` with a spoken
  caveat rather than stalling the worker at the door.
