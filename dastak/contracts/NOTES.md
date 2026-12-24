# contracts

`index.ts` is the one definition of everything that crosses a boundary: phone →
server, server → Claude, server → phone. Both sides import it, so a change
that breaks one side fails to compile rather than failing at a door.

It is deliberately not the HCM model. HCM's shapes are wider and carry fields
nobody speaks — ids, audit details, row versions. `server/hcm` maps between
them. Where a field has an obvious HCM counterpart it is named for it and the
mapping is in the comment; the full mapping with citations is in
`specs/SUMMARY.md`.

## How to run

Types only — nothing to run. `COMMANDS` is the one runtime export.

## How to test

```bash
cd dastak && npm run typecheck
```

## Status

Complete for the scaffold: `VisitCapture`, `DuplicateCheckRequest` /
`Response`, `VisitResult`, `SkipRecord` and `Command` are all defined.

## Known issues

- Frames are base64 strings in the contract. Simple, and about 33% larger than
  the bytes; if visit payloads get too big this is the first thing to change.
- No version field. If the phone and server are ever deployed apart, an old
  phone will post a shape the server no longer expects, silently.
- `VisitResult.scenario.id` refers to a scenario in the tenant config, which
  the type system cannot check.
