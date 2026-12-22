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

## How to test

On a real phone, in Chrome, with the phone chest-mounted and an earphone in.
Desktop testing will not surface the problems that matter: background noise,
a bad GPS fix, and a camera pointing at a wall.

## Status

Placeholder page only: it shows service health and the five-step journey. No
microphone, no camera, no capture.

## Known issues

- `webkitSpeechRecognition` is Chrome-only and stops on silence; it needs
  restarting to run through a whole visit.
- Screen lock will kill both recognition and camera. Unsolved.
- No offline story yet, and a field worker will lose signal.
