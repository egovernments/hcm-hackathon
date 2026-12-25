# Other people's work in this folder

## Copied here

| What | Where | Licence |
|---|---|---|
| Fira Sans | `ui/shared/fonts`, `platform/writer/fonts` | SIL Open Font License 1.1, text beside the fonts |
| Roboto, Roboto Condensed | the same folders | SIL Open Font License 1.1, text beside the fonts |
| Roboto (older version) | `services/export/fonts` | Apache 2.0, `LICENSE-Roboto.txt` |
| Charis SIL | `ui/shared/fonts` | SIL Open Font License 1.1, text beside the fonts |
| Three icons (microphone, speaker, keyboard) after [Material Icons](https://github.com/google/material-design-icons) | `platform/call/public/app.css` | Apache 2.0 |
| Noto Sans | `services/export/fonts` | SIL Open Font License 1.1, `LICENSE-NotoSans.txt` |
| DejaVu Sans | `services/export/fonts` | Bitstream Vera licence, `LICENSE-DejaVu.txt` |
| Outlines of African countries, from [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/) | `services/export/geo` | Public domain |
| Parts of [lenspack](https://github.com/theflywheel/lenspack)'s files, as patches with our changes | `lenspack-changes` | Apache 2.0, `LICENSE-lenspack` |
| Scripts in the page frame of the sign-in theme, from [Keycloak](https://github.com/keycloak/keycloak) 26.8.2 | `platform/identity/theme/digit/login/template.ftl` | Apache 2.0 |

`platform/identity/theme/sync.py` copies the web fonts from `ui/shared` into the sign-in theme when it starts.

## Followed, not copied

- Colours and sizes follow DIGIT's design site and its MIT-licensed packages (`@egovernments/digit-ui-components-css`, `digit-ui-health-css`).
- The made-up tables follow the public table definitions in [health-campaign-services](https://github.com/egovernments/health-campaign-services).
- No DIGIT, eGov or ministry logo is included.

## Installed separately

Package files name them with their versions. The ones to know about:

- [lenspack](https://github.com/theflywheel/lenspack): Apache 2.0.
- `lucide-react` (icons) and `world-atlas` (Natural Earth outlines): ISC.
- **pypdfium2**, used by `services/export` and `platform/writer`: Apache-2.0 or BSD-3-Clause, with PDFium under its own permissive licences. The others we checked are under permissive licences too.
