// More made-up flags for the full mock, on top of FLAG_SCRIPT in seed.js, so
// that the Home page has groups to open and more than one page of lines. Same
// rules as there: every worker is a made-up pseudonym, and nothing is real.

import { wref } from "./seed.js";

const clock = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** One flag each for several workers: the same rule, area and day. `from` is the first event, in minutes of the day. */
const several = (firstId, firstWorker, { rule, area, from, detected, values }) =>
  values.map((measured, i) => ({
    id: firstId + i, rule, area, worker: wref(firstWorker + i), measured, event: clock(from + i), detected, actions: [],
  }));
const one = (id, rule, worker, area, measured, event, detected) => ({ id, rule, area, worker: worker && wref(worker), measured, event, detected, actions: [] });

export const GROUP_FLAGS = [
  // A night without network in ward 1: enough workers that a dismissal needs a look at the sample first.
  ...several(1101, 301, {
    rule: "R-SYNC-01", area: "d1/b1/a1/", from: 8 * 60 + 10, detected: "08:40",
    values: [25, 38.5, 27, 31, 44, 26.5, 29, 33.5, 25.5, 41, 28, 36, 30, 26, 47.5, 32, 27.5, 39, 34, 25, 29.5, 37, 28.5, 43],
  }),
  // The medicine was given at a school, so many homes were recorded at one spot.
  ...several(1131, 331, { rule: "R-SPOT-01", area: "d1/b1/a2/", from: 9 * 60 + 5, detected: "09:20", values: [21, 24, 23, 27, 22, 26, 23, 25] }),
  // Fast entries in ward 3, one of them more than twice the limit.
  ...several(1141, 341, { rule: "R-RATE-01", area: "d1/b1/a3/", from: 10 * 60 + 5, detected: "10:20", values: [21, 24, 44, 23, 29, 26] }),
  ...several(1151, 351, { rule: "R-LOAD-03", area: "d1/b2/a4/", from: 9 * 60, detected: "09:15", values: [3, 4, 3.5, 5, 3, 6, 4.5] }),
  ...several(1161, 361, { rule: "R-SYNC-01", area: "d1/b2/a5/", from: 8 * 60 + 40, detected: "09:00", values: [26, 31, 25, 28.5, 40, 27, 35, 29, 33] }),

  // One worker with several flags in one area.
  one(1171, "R-LOAD-03", 371, "d1/b1/a2/", 5, "09:20", "09:30"),
  one(1172, "R-SYNC-01", 371, "d1/b1/a2/", 29, "09:25", "09:30"),
  one(1173, "R-LOAD-02", 372, "d1/b1/a3/", 31, "09:40", "09:50"),
  one(1174, "R-LOAD-03", 372, "d1/b1/a3/", 4, "09:42", "09:50"),
  one(1175, "R-HOURS-01", 372, "d1/b1/a3/", 6, "04:35", "09:50"),
  // The first one waited so long that it went to the campaign manager, before the second one came.
  one(1176, "R-RATE-01", 373, "d1/b2/a5/", 27, "07:45", "07:50"),
  one(1177, "R-LOAD-01", 373, "d1/b2/a5/", 11, "08:50", "08:58"),

  // Flags that fit no group.
  one(1181, "R-LOAD-02", 381, "d1/b1/a1/", 24, "08:30", "08:45"),
  one(1182, "R-LOAD-03", 382, "d1/b1/a1/", 3.5, "09:05", "09:10"),
  one(1183, "R-LOAD-02", 383, "d1/b1/a2/", 28, "08:50", "09:05"),
  one(1184, "R-LOAD-03", 384, "d1/b1/a3/", 6, "09:30", "09:35"),
  one(1185, "R-SKIP-01", null, "d1/b1/a1/", 23, "10:00", "10:15"),
  one(1186, "R-SKIP-01", null, "d1/b2/a4/", 27, "10:00", "10:15"),
  one(1187, "R-DUP-01", 387, "d1/b1/a2/", 2, "09:55", "10:00"),
  one(1188, "R-DUP-01", 388, "d1/b2/a5/", 3, "10:12", "10:15"),
  one(1189, "R-LOAD-02", 389, "d1/b2/a4/", 35, "09:15", "09:25"),

  one(1191, "R-SPOT-01", 391, "d1/b1/a3/", 26, "10:20", "10:30"),
  one(1194, "R-RATE-01", 394, "d1/b1/a2/", 25, "09:50", "09:55"), // nobody started it, so it was reported
  one(1192, "R-AGE-01", 392, "d1/b1/a2/", 7, "10:05", "10:10"),
  one(1193, "R-COUNT-01", null, "d1/b2/a5/", 18, "09:40", "09:45"),

  // The fifth decision about many homes at one spot. From five on, the past counts: most were dismissed, so these flags come under "Quick check".
  {
    ...one(1190, "R-SPOT-01", 390, "d1/b1/a1/", 24, "08:00", "08:05"),
    actions: [{ at: "08:15", by: "sup-aisha", action: "DISMISS", reason_code: "OTHER", note: "The team gave the medicine at the clinic, as planned." }],
  },
];
