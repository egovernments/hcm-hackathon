# web/camera

Eyes. The phone is chest-mounted and nobody aims it, so this grabs stills on a
timer and at moments that matter rather than taking photographs.

- The **doorway frame**: one still at `dastak`, used for the duplicate check.
- **Visit frames**: stills through the visit, evidence for the brain that the
  handover and the demonstration actually happened.

## How to run

Part of the static app; served at `/`. Needs `getUserMedia`, which needs a
secure context and a camera permission the worker grants once.

## How to test

Chest-mounted, walking. A camera at chest height on a moving person produces
blur, bad exposure at a dark doorway and a lot of frames of nothing — none of
which show up testing at a desk.

## Status

Empty. `VisitCapture.doorwayFrame` and `.frames` are fixed as base64 JPEG in
`contracts/index.ts`; no code.

## Known issues

- Frame rate and JPEG quality are unchosen, and they set the upload size. The
  server body limit is 25 MB today, which a long visit could exceed.
- Frames show people and the inside of their homes. They are sent to Claude
  for analysis and must not be written to disk or logged; `.gitignore` blocks
  images from the repo as a backstop.
- Screen lock stops the camera stream.
- No autofocus or exposure control, so a dark doorway may yield nothing usable.
