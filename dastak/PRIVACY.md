# Dastak: privacy

What the code does as of 23 December 2026. If you change what is collected,
sent, stored or logged, change this file in the same PR.

## What Dastak collects

While a shift is running, the phone takes:

- **Microphone audio**, including what the family says at the door.
- **Still photos** from the camera: one at the doorway and others during a visit. No video.
- **GPS position** and its accuracy, and the times a visit starts and ends.
- **The worker id**.

From what is said, Dastak works out who lives in the house: names, ages, gender,
relationship, sickness and fever answers, what happened to each child's dose, and
reasons for a refusal or skip.

## Where it goes

| To | What it gets |
|---|---|
| **ElevenLabs** (speech to text) | Microphone audio, streamed straight from the phone while the engine is listening, between visit commands too. Stretches the phone judges quiet are sent as silence. |
| **The Dastak server** | The transcript, photos, GPS, times, worker id and the visit result. |
| **Claude** (Anthropic) | The transcript, a sample of the visit's photos scaled down, visit times and GPS accuracy. On a second or later round, also the previous result, which holds names and the household's position. |
| **HCM** | Names, gender, a date of birth worked out from the age, household position and member count, the dose outcome and referrals. A skipped door is filed as a closed household, with the head's name if known. |
| **Dastak's own record** (on the server) | The full visit result with names, the caregiver's refusal reason, the recipient's name, the skip reason in the worker's words, GPS and worker id. These are not sent to HCM. |
| **The supervisor record** (on the server) | Facts for checking a visit: worker id, times, GPS, each child as a number with an age band, dose and SOP results, and hashes of the photos. No names, no words, no pictures. |

Also:

- Spoken lines, which can include a child's name, are read by the phone browser's
  speech synthesis. Dastak prefers a voice on the phone but may use an online one.
- The supervisor page loads its map library from unpkg.com and its map tiles from
  OpenStreetMap, which can see the area being viewed.
- The HCM check page (`/hcm-check/`, behind `CHECK_PASSWORD`) shows records read
  from HCM, names included.
- The supervisor page is behind `SUPERVISOR_PASSCODE`.

Dastak's code sets no retention period for ElevenLabs, Anthropic or HCM. Their
own terms apply. The two records on the server are a SQLite file in the
container: nothing deletes it on a schedule, and a redeploy loses it.

## What is never stored

Dastak's server does not write photos or audio to disk or to a database, and no
video is taken. The visit app uploads none of them to storage either.

**The exception is test mode.** Opened as `/?log`, the visit app uploads each
saved or skipped visit's photos, audio, transcript, result, and the tester's name
and phone model to the team's Drive test log. The camera, voice and server test
pages upload their runs there too. Use test mode and the test pages only with
team members and made-up households. See `web/evidence/NOTES.md`.

## What is never logged

For HCM and Claude failures, the server log gets step, status and code, never
their error text. Dastak's log lines do not include transcripts, names, phone
numbers, GPS, photos, credentials or the HCM username. They do include visit ids
and counts.

A request whose body is not valid JSON gets a generic 400. The log line has the
route, status and an error code, and no part of the body.

## Synthetic data only

The team's rule: made-up names in every fixture, test and HCM write, and no
photo, audio or video of a real person in git. The code does not check that a
name is made up. It marks the HCM records it creates with a `dastak-` reference,
and images and audio files are gitignored.
