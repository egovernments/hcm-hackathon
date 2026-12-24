// A finished report's page (the reports app's /r/...), made still for the preview: everything that sends, changes, asks, downloads or leads away is taken out here, on the server.
// The browser then shows it in a frame that may run no script, send no form and open nothing (preview.tsx).
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const GONE = new Set(["script", "noscript", "template", "form", "button", "input", "select", "textarea", "iframe", "frame", "object", "embed", "portal", "link", "base", "header", "nav", "audio", "video", "dialog"]);
const OFF = /(?:^|\s)(rd-do|rd-chips|rd-ask|rd-file|rd-sent|rd-skip|rd-printed|rd-fr)(?:\s|$)/; // Send, Change and Download; the questions to the AI; its panel; the file being made; when it was shared; for the keyboard; for paper; the note in French
const TAG = /<!--[^]*?-->|<(\/?)([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g, ATTR = /\s+([^\s=>"'/]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+))?/g;
const bare = (v = "") => v.replace(/^["']|["']$/g, "");
/** What is left of a tag's attributes: nothing that runs, loads, sends or leads anywhere. A link inside the drawing itself (#...) stays. */
function attributes(text) {
  let out = ""; for (const [, name, value] of text.matchAll(ATTR)) { const n = name.toLowerCase(), v = bare(value);
    if (/^on/.test(n) || ["src", "srcset", "srcdoc", "action", "formaction", "target", "ping", "download", "autofocus", "accesskey", "contenteditable"].includes(n) || (/(^|:)href$/.test(n) && !v.startsWith("#"))) continue;
    if (n === "style" && /url\(|@import|expression/i.test(v)) continue; if (n === "data-edit" || n === "data-q" || n === "data-ask" || n === "data-script" || n === "data-drill" || n === "data-at") continue;
    out += ` ${name}${value === undefined ? "" : `=${value}`}`; }
  return out;
}
const LOOK = "<style>a{color:inherit!important;text-decoration:none!important;cursor:default}body{padding-bottom:0!important}</style>"; // what was a link doesn't look like one
export function still(html) {
  let out = "", at = 0, gone = null, deep = 0;
  for (const m of html.matchAll(TAG)) {
    const [all, close, raw, rest] = m, tag = raw?.toLowerCase(); if (m.index < at) continue;
    if (!gone) out += html.slice(at, m.index); at = m.index + all.length; if (!tag) continue; // a comment
    if (gone) { if (tag === gone && !/\/\s*$/.test(rest)) deep += close ? -1 : 1; if (deep === 0) gone = null; continue; }
    if (close) { out += GONE.has(tag) ? "" : tag === "head" ? `${LOOK}</head>` : `</${raw}>`; continue; }
    if (tag === "style") { const end = html.indexOf("</style", at); if (end < 0) break; out += all + html.slice(at, end); at = end; continue; }
    if (tag === "script") { const end = html.slice(at).search(/<\/script\s*>/i); if (end < 0) { at = html.length; break; } at += end + html.slice(at + end).indexOf(">") + 1; continue; } // its text may hold anything, also what looks like a tag
    const cls = bare(/\sclass\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/i.exec(rest)?.[1]), empty = VOID.has(tag) || /\/\s*$/.test(rest);
    if (GONE.has(tag) || OFF.test(cls) || (tag === "meta" && /http-equiv/i.test(rest))) { if (!empty) { gone = tag; deep = 1; } continue; }
    out += `<${raw}${attributes(rest)}${/\/\s*$/.test(rest) ? "/" : ""}>`;
  }
  if (!gone) out += html.slice(at);
  return out.replace(/(<div class="rd-what"><p>)Draft: /, "$1"); // people get it as a report
}
