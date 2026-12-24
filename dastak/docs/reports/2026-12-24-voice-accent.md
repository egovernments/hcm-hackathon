# Indian English earphone voice (#432)

Branch `dastak-voice-accent`.

## Done
- `speechVoice.lang` (`en-IN`) in `config/tenants/kb.json`, served to the phone
  by `GET /api/voice/config`.
- The phone picks the best installed voice for it (exact, then alike; offline
  first), else its default voice with the language still set.
- The voice test page shows the choice.
- The earphone fix (#232) is unchanged: cancel/resume, watchdog, retry on the
  default voice, low tone, "Not heard".

## Checked
- `npm run lint`, `npm run typecheck`, `npm test` pass.
- Soak, 4 minutes in headless Chrome: 66 lines, 2 marked unheard, 0 lost
  silently.
- Test page in headless Chrome, which lists no voices: falls back and says so.

## Not checked
The accent on the Moto. Headless Chrome has no voices to choose from.
