# Four days in the field: a simulation

What does an engine add that acts on field reports by itself, once a person has said yes? This page plays a made-up campaign round three times: with paper, with HCM on phones, and with phones and such an engine.

**Simulated, not measured.** Every input is a guess, listed with its range in `public/js/assumptions.js`. Move the sliders to try others. The page isn't connected to an engine, and nothing is sent to anybody.

```bash
node server.mjs                      # http://127.0.0.1:18595, needs Node 24; FIELD_HOST and FIELD_PORT change it
node --test test/*.test.mjs          # the calculation, its built-in faults and the wording
```

The calculation is in `world.js`, `team.js`, `plan.js`, `round.js` and `many.js`; the other files in `public/js` draw the page. The first design and what became of it: `docs/product/FIELD-SIMULATION.md`.

`server.mjs` uses two small files from `platform/engine/core/http`; the engine itself isn't in this copy.
