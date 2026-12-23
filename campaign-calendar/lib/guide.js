// Shows INTEGRATION.md as a page, so that developers of other systems read the same guide as this repository has.
import { readFileSync } from "node:fs";

const FOR_THE_REPOSITORY = /^AI assistants/; // it needs a file from the repository
const html = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const idOf = (heading) => heading.toLowerCase().replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "-");
/** Code, bold and links to a part of this page. Any other link is shown as text. */
const inline = (s) => html(s).replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/\[([^\]]+)\]\((#[\w-]+)?[^)]*\)/g, (_, text, to) => (to ? `<a href="${to}">${text}</a>` : text));

/** The few kinds of Markdown that the guide uses: headings, tables, lists, code and paragraphs. */
export const toHtml = (markdown) => {
  const out = [], lines = markdown.split("\n"), take = (re) => { const got = []; while (lines.length && re.test(lines[0])) got.push(lines.shift()); return got; };
  while (lines.length) {
    const line = lines[0], list = /^(-|\d+\.) /.exec(line);
    if (!line.trim()) lines.shift();
    else if (line.startsWith("```")) { lines.shift(); const code = take(/^(?!```)/); lines.shift(); out.push(`<pre tabindex="0"><code>${html(code.join("\n"))}</code></pre>`); }
    else if (/^#+ /.test(line)) { const [marks, ...words] = lines.shift().split(" "), text = words.join(" "); out.push(`<h${marks.length} id="${idOf(text)}">${inline(text)}</h${marks.length}>`); }
    else if (line.startsWith("|")) {
      const [head, , ...rows] = take(/^\|/).map((l) => l.split("|").slice(1, -1).map((c) => inline(c.trim())));
      out.push(`<div class="scroll" tabindex="0"><table><thead><tr>${head.map((c) => `<th scope="col">${c}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
    } else if (list) { const tag = list[1] === "-" ? "ul" : "ol"; out.push(`<${tag}>${take(/^(-|\d+\.) /).map((l) => `<li>${inline(l.replace(/^(-|\d+\.) /, ""))}</li>`).join("")}</${tag}>`); }
    else out.push(`<p>${inline(take(/^(?!```|#|\||(-|\d+\.) |\s*$)/).join(" "))}</p>`);
  }
  return out.join("");
};

export const guidePage = (address) => {
  const [intro, ...parts] = readFileSync(new URL("../INTEGRATION.md", import.meta.url), "utf8").split(/\n(?=## )/);
  const lead = intro.split("\n").filter((l) => l.trim() && !/^# |localhost/.test(l)).join("\n");
  return `<div class="guide">${toHtml([lead, ...parts.filter((p) => !FOR_THE_REPOSITORY.test(p.slice(3))).map((p) => p.split("\n").filter((l) => !/^\|.*#ai-assistants/.test(l)).join("\n"))].join("\n\n").replaceAll("http://localhost:8080", address))}</div>`;
};
