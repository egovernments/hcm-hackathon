// Stands in for lib/mind.mjs in tests and pictures: same form, a few fixed rules, no model. It uses the tools it is given, so those are tested for real.
export function makeMind() {
  return { ready: () => true, async warm(tools) { console.log(JSON.stringify({ what: "ready_for", tools: Object.keys(tools ?? {}).sort() })); if (tools?.figures) console.log(JSON.stringify({ what: "warmed", tool: tools.figures.tool.name })); }, async turn({ kind, text, draft, tools, signal, caller, campaign }) {
    if (/my role/i.test(text)) return { report: null, say: `${caller.role}, ${caller.places.length}. ${campaign}`, end: false, urgent: false };
    const whole = (t) => (draft && t ? `${draft} ${t}` : t) || null;
    const nothing = { report: null, say: null, end: false, urgent: false }, parts = text.match(/[^.!?]+[.!?]*/g).map((s) => s.trim()).filter(Boolean), asks = parts.filter((s) => s.endsWith("?")), tells = parts.filter((s) => !s.endsWith("?"));
    if (/^bad/i.test(text)) throw Object.assign(new Error("no"), { code: "failed" }); if (kind === "in") { if (tools.figures) return { ...nothing, say: "There are figures in this call." }; const r = await tools.reports({}, { signal }); return { ...nothing, say: r.ok ? r.text.split("\n")[0] : r.say }; }
    if (!asks.length) return /bye/i.test(text) ? { ...nothing, end: true } : { ...nothing, report: whole(text), urgent: /breathe/.test(text) };
    let say = "I can only take reports."; if (/my report/i.test(text)) { const r = await tools.reports({}, { signal }); say = r.ok ? r.text.split("\n")[0] : r.say; } else if (/how many/i.test(text)) { if (!tools.figures) say = "I can't look that up on the phone yet."; else { const r = await tools.figures.ask({ question: text }, { signal }); say = r.ok ? r.text : r.say; } }
    return { ...nothing, report: whole(tells.join(" ")), say };
  } };
}
