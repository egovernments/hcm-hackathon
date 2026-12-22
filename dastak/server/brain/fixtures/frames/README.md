# fixtures/frames

Camera stills for the fixtures - empty for now. The fixtures run
transcript-only (`capture.frames: []`).

A colleague is filming the handover moments (blister in hand, first dose
given, doorway). When those land:

- drop them here as `<fixture-name>-<n>.jpg`;
- the eval loads any `frames/<fixture-name>-*.jpg` it finds, base64-encodes
  them and puts them on `capture.frames` oldest-first - no fixture JSON edit
  needed;
- frames may contain faces: they go to Claude for analysis only, are never
  written anywhere else, and must never be committed if a real household is
  identifiable. Staged/demo footage only in git.
