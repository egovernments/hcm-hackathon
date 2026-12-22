# web/visit

The visit state machine — the part that holds the voice-only flow together.

```
idle ──"dastak"──► checking duplicate ──► capturing ──"dastak done"──► thinking
  ▲                      │                    │                          │
  │                 "same"/"new"          "dastak skip"                   ▼
  └──────"okay"──── filing ◄──── answering gaps ◄──── readback ◄──────────┘
```

It owns: which state the visit is in, what `web/voice` is allowed to act on in
that state, when `web/camera` grabs a frame, and what gets posted to the server.
It assembles the `VisitCapture` and renders the returned `VisitResult` as
speech, not as a screen.

## How to run

Part of the static app; served at `/`.

## How to test

Intended: the state machine as a pure reducer over command events, so every
path — including skip, possible-match-then-`new`, and gaps answered out of
order — can be tested without a microphone. Then on a phone, at a real door.

## Status

Empty. The states above are the design; no code.

## Known issues

- No recovery path if the worker walks away mid-visit, or says `dastak` at the
  next door without ever saying `dastak done`.
- A visit that fails to upload has nowhere to go: there is no offline queue,
  and the container's SQLite is wiped on redeploy.
- Gaps are read out one at a time by priority, but answering them out of order
  — which is what people actually do — is not designed yet.
