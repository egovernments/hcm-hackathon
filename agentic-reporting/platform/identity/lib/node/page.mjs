// The two small pages apps show before Keycloak: "Choose your organisation" and "You are not signed in". The DIGIT look, in one self-contained page.
// Colours and sizes are ui/shared/tokens.css, theme "digit". ./install checks that they still match.
import { readFileSync } from "node:fs";
const face = (family, weight, file) => { // Roboto travels inside the page, because the app that shows it may not serve /shared. Without the file, the system typeface is used
  try { return `@font-face{font-family:"${family}";font-weight:${weight};src:url(data:font/woff2;base64,${readFileSync(new URL(`../../theme/digit/login/resources/css/fonts/${file}.woff2`, import.meta.url)).toString("base64")}) format("woff2")}`; } catch { return ""; }
};
const CSS = `${face("Roboto", 400, "roboto-latin-400-normal")}${face("Roboto Condensed", 700, "roboto-condensed-latin-700-normal")}
*{box-sizing:border-box}body{margin:0;background:#eeeeee;color:#363636;font:1rem/1.5 Roboto,system-ui,sans-serif;overflow-wrap:break-word}
header{display:flex;align-items:center;gap:1rem;min-height:4.5rem;padding:0 1.5rem;background:#ffffff;border-bottom:1px solid #d6d5d4;box-shadow:0 1px 2px rgb(0 0 0/.16);font-weight:700}
.logo{display:inline-grid;place-items:center;min-width:4rem;height:2rem;border:1px dashed #505a5f;color:#6b6b6b;font-size:.8125rem;font-weight:400}
main{width:min(100%,30rem);margin:0 auto;padding:2rem 1rem 3rem;display:grid;gap:1rem}
section{display:grid;gap:1rem;padding:1.5rem;background:#ffffff;border-radius:12px;box-shadow:0 1px 2px rgb(0 0 0/.16)}
h1{margin:0;font:700 2rem/1.14 "Roboto Condensed",Roboto,system-ui,sans-serif;color:#0b4b66}p{margin:0}
a{display:flex;align-items:center;justify-content:space-between;gap:1rem;min-height:3.5rem;padding:.75rem 1rem;border:1px solid #505a5f;border-radius:8px;color:#b0420b;font-weight:700;text-decoration:none}
a::after{content:"";flex:none;width:.5rem;height:.5rem;border:solid;border-width:2px 2px 0 0;transform:rotate(45deg)}
a:hover{background:#fafafa}a:focus-visible{outline:3px solid #0b4b66;outline-offset:2px}
.demo{justify-self:start;padding:.5rem .75rem;border-radius:8px;background:#deefff;font-size:.875rem}
@media (max-width:40rem){header{min-height:3.5rem;padding:0 1rem}main{padding-top:1rem}section{padding:1rem}}`;
/** What the page may load: its own style and typeface, nothing else. */
export const CSP = "default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:; base-uri 'none'; frame-ancestors 'none'";
/** `title` and `body` are HTML, already escaped by the caller. `madeUp`: every person here is invented. */
export const page = (title, body, { madeUp = false } = {}) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><link rel="icon" href="data:,"><style>${CSS}</style></head><body><header><span class="logo">Logo</span>Campaign reports</header><main><section><h1>${title}</h1>${body}</section>${madeUp ? `<p class="demo">Demo: made-up people</p>` : ""}</main></body></html>`;
