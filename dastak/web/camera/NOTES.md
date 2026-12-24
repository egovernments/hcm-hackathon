# web/camera

Eyes. The phone is chest-mounted and nobody aims it, so this grabs stills on a
timer and at moments that matter rather than taking photographs.

- The **doorway frame**: one still at `dastak`, used for the duplicate check.
- **Visit frames**: stills through the visit, evidence for the brain that the
  handover and the demonstration actually happened.

## For M6

```js
import { createCamera } from '../camera/index.js';

const camera = createCamera();               // or new StubCamera(), no phone needed
camera.onError(({ spoken }) => say(spoken)); // attach before start()

camera.start();                                 // at "dastak"
const doorway = await camera.grabDoorwayFrame(); // waits for the camera
const gps = await camera.getGps();               // up to 15 s; need not block the above
const frames = await camera.stop();              // at "done", "skip" or "cancel"
```

| Call | Returns | On failure |
|---|---|---|
| `start()` | `true` once a picture is coming in | `false`, `error` event |
| `grabDoorwayFrame()` | base64 JPEG, no `data:` prefix | `null` |
| `getGps()` | `{lat, lng, accuracyM}`, also after `stop()` | `null`, `error` event |
| `stop()` | up to 15 frames, oldest first, doorway not included | `[]` |
| `heldGps(maxAgeMs, maxAccuracyM)` | the latest position from the shift's watch, if fresh and accurate enough; only while a visit is open | `null` |

- No method rejects. Every failure is an `error` event with `code` and `spoken`
  (the `error` event is dispatched on the module, which is an `EventTarget`).
- One visit at a time: call `stop()` before the next `start()`. A repeated
  `start()` is ignored, except to retry a camera that never gave a picture.
- `getGps()` returns at once for a fix of 20 m or better, settles for the best
  one after 4 s, and gives up after 15 s.
- One location watch runs for the whole shift, from the first `start()`; it is
  not cleared at `stop()` (#461), so the fix is warm at the next door. Between
  doors only the latest position is held, in memory: it is never emitted,
  logged or returned (`heldGps()` gives `null` with no visit open). A visit's
  own fix (`getGps()`) only takes positions that arrive after its `start()`.
  A denied permission clears the watch and the held position, so each visit
  asks again and warns, as before.

## Frames

- One every 1.5 s, plus one at `stop()`. Long visits are thinned as they go, so
  memory stays at about 60 frames.
- `stop()` picks 15 evenly spaced, first and last included. A visit shorter
  than about 15 s has fewer than 10 and returns them all, without duplicates.
- Each frame is at most 124,999 base64 characters, so 15 plus the doorway stay
  under 2,000,000. It starts at 1280 px, quality 0.7, and steps down to fit.
- Nothing is written to disk or logged, and the buffer is dropped at `stop()`.

## How to run

Part of the static app. `web/` has no build step, so the compiled `.js` is
committed next to each `.ts`. **Edit the `.ts`, rebuild, commit both.** The
root `npm run typecheck` does not cover this folder.

```bash
cd dastak && npm install && npm --prefix web/camera run build
```

Test page for the phone: `/camera/camera-test.html` (HTTPS or `localhost`).
On Stop it **uploads the photos and GPS** to the team's test log
(`web/evidence/NOTES.md`), so build `web/evidence` too.

## How to test

```bash
cd dastak && npm --prefix web/camera test   # typecheck, build, unit tests
```

The tests fake the camera, GPS, wake lock and page. Then on a phone,
chest-mounted and walking: a camera at chest height on a moving person produces
blur, bad exposure at a dark doorway and a lot of frames of nothing — none of
which show up testing at a desk.

## Status

Built and unit-tested; checked in desktop headless Chrome with a fake camera.
**Not yet tried on a phone.** The checklist is in
`docs/reports/2026-12-22-s3-camera.md`.

## Known issues

- Screen lock or switching apps stops capture. The wake lock and camera are
  taken back on return, but the gap has no frames.
- The first camera and location permission prompts need a tap. Grant them
  before the shift.
- The doorway frame takes about a second after `start()`: camera opening plus
  0.6 s for exposure to settle.
- No autofocus or exposure control, and no blur check, so a dark doorway may
  yield nothing usable.
- Frames show people and the inside of their homes. They are sent to Claude
  for analysis and must not be written to disk or logged by anything downstream.
  The one exception is the test page, which saves them to the team's Drive:
  photograph only people who have agreed.
