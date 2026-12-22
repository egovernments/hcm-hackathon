# web

The phone app. Static, mobile-first, served from `/`. Plain HTML/CSS/JS — no
build step, so what is in this folder is what the phone runs.

The flow is voice-only and does not change: the worker's hands are full and the
phone is on their chest. Nothing in the visit may require a tap. The screen is
for reassurance between doors, not for input during one.

## How to run

Served by the server at `/`:

```bash
cd dastak && npm start   # then open http://localhost:8080
```

Speech recognition needs Chrome, and the microphone and camera need a secure
context — `localhost` is treated as secure, any other host needs HTTPS.

Test pages, which save their results to the team's test log (`evidence/`):
`/server-test.html`, `/camera/camera-test.html`, `/voice/voice-test.html`.

## How to test

On a real phone, in Chrome, with the phone chest-mounted and an earphone in.
Desktop testing will not surface the problems that matter: background noise,
a bad GPS fix, and a camera pointing at a wall.

## Status

`/` runs the hands-free visit (`visit/`, using `voice/` and `camera/`): one
Start tap, then a large read-only screen. Not yet tried on a phone.

## Known issues

- Screen lock will kill both the mic and the camera. The page holds the screen
  on, but pressing the power button still stops them.
- No offline story yet, and a field worker will lose signal.
