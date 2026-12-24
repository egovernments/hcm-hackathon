// Lets an AI assistant ask the calendar questions, over the Model Context Protocol (stdio). It only reads.
import { createInterface } from "node:readline";

const base = (process.env.CALENDAR_URL || "http://localhost:8080").replace(/\/$/, "");
const api = async (path, body) => {
  const res = await fetch(base + path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message || `The calendar answered ${res.status}`);
  return res.json();
};
const findDistrict = ({ districts }, asked) => {
  const wanted = String(asked ?? "").trim().toLowerCase();
  const found = districts.find((d) => [d.code, d.name].some((v) => v.toLowerCase() === wanted));
  if (!found) throw new Error(`Unknown district "${asked}". Known districts: ${districts.map((d) => d.name).join(", ")}`);
  return found;
};
const text = { type: "string" };
const district = { ...text, description: "District name, for example Bellary" };
const day = { ...text, description: "YYYY-MM-DD" };
const MAX_DAYS = 60;
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);
const show = (c) => ({ name: c.name, organisation: c.org, category: c.category, start: c.start, end: c.end, status: c.status, source: c.source });
/** A campaign whose first day has passed runs only once its organisation says so. */
const underway = (c, today) => (c.start > today || c.end < today || !["planned", "confirmed"].includes(c.status) ? {} : { progress: c.status === "confirmed" ? "running" : "start not confirmed" });
const alertsOf = ({ emergencies = [], districts }, code) => emergencies.filter((e) => !code || e.districts.includes(code)).map((e) => ({ title: e.title, since: e.day, shown_until: e.until, districts: e.districts.map((d) => districts.find((x) => x.code === d)?.name || d) }));

const names = (description) => ({ type: "array", items: text, description }), number = (description) => ({ type: "integer", description }), choice = (values, description) => ({ ...text, enum: values, description });
/** One step for run_plan. lib/plan.js checks and runs it, and a test keeps the two lists the same. */
const STEP = {
  check: choice(["coming", "dates", "free", "overlaps", "count", "sets", "fix", "calc", "results", "missed", "emergencies"], "coming lists campaigns; dates checks dates for a new one; free finds clear dates, in all the districts at once; overlaps lists pairs; count counts for each district, month and so on; sets puts two earlier steps together; fix says which campaign to move to settle each open clash; calc adds up days; results says how earlier campaigns went, as sums over all organisations; missed lists places not reached, only for signed-in people on the calendar itself; emergencies lists open emergency alerts and the campaigns they touch"),
  use: { type: "array", items: { type: "integer" }, description: "Numbers of earlier steps, from 1, whose results fill the matching field of this one" },
  district: names("District names, any of them. A state's name for a whole state"), start: day, end: day, category: names("Campaign types, any of them"), organisation: names("Organisations, any of them"),
  name: names("Words in the campaign's name"), include_past: { type: "boolean", description: "Also campaigns that have ended. Without it, and without start, only those from today on" },
  status: choice(["planned", "confirmed", "completed", "cancelled"], "Leave out for all but cancelled"), source: choice(["hcm", "partner"], "Planned in HCM, or by partners"),
  progress: choice(["running", "not_confirmed"], "running: under way, and its organisation confirmed the start. not_confirmed: the first day has passed, but nobody confirmed the start"),
  weak: { type: "boolean", description: "For results: only where people were missed" },
  min_days: number("Lasts at least this many days"), max_days: number("Lasts at most this many days"),
  with_organisation: names("The other side of an overlap"), with_category: names("The type on the other side of an overlap"), with_source: choice(["hcm", "partner"], "HCM or partners on the other side of an overlap"),
  only: choice(["clash", "combine"], "For overlaps"), open: { type: "boolean", description: "Only overlaps that still need a decision" }, days: number("For free: days in a row, 1 to 60"),
  measure: choice(["campaigns", "overlaps", "clashes", "chances_to_combine"], "For count"), for_each: choice(["district", "state", "organisation", "type", "month", "status", "source"], "For count and calc"),
  calc: choice(["total_days", "average_days", "busy_days", "longest_gap"], "For calc. busy_days are days with at least one campaign, longest_gap is the longest run of days without any"), sort: choice(["start", "end", "days", "name", "changed"], "For coming. order most puts the latest or longest first"),
  order: choice(["most", "fewest"], "For count, calc, and coming with sort"), take: number("For count, calc and coming: keep the first this many"), at_least: number("For count"), at_most: number("For count. 0 finds those with none"),
  op: choice(["both", "either", "but_not"], "For sets"), a: number("For sets: a step number"), b: number("For sets: a step number"),
};

const runSteps = async (steps) => {
  const reply = (await api("/api/ask/run", { forms: [{ kind: "checks", checks: steps }] })).replies[0];
  if (reply.form.kind !== "checks") throw new Error(reply.text || "These steps do not fit together");
  const byId = new Map((await api("/api/campaigns")).campaigns.map((c) => [c.id, c]));
  return { steps: (reply.steps || []).map(({ title, text }) => ({ title, text })), answers: reply.answers.map(({ title, text, rows, free, groups, table, cards }) => ({ title, text, ...(cards ? { cards: cards.map(({ title, about, level, lines }) => ({ title, about, ...(level ? { level } : {}), ...Object.fromEntries(lines) })) } : {}), ...(table ? { table: table.rows.map((r) => Object.fromEntries(table.columns.map((name, i) => [name, r.cells[i]]))) } : {}), ...(free ? { free } : {}), ...(groups?.length ? { groups } : {}), ...(rows.length ? { found: rows.map((r) => ({ campaigns: r.ids.map((id) => byId.get(id)).filter(Boolean).map(show), type: r.type, note: r.note })) } : {}) })) };
};

const tools = {
  whats_coming: {
    description: "Lists health campaigns running or coming to a district, with any overlaps between them and any open emergency alert there.",
    inputSchema: { type: "object", properties: { district, from: day, to: day }, required: ["district"] },
    run: async (input) => {
      const boot = await api("/api/bootstrap"), d = findDistrict(boot, input.district);
      const from = input.from || boot.today, to = input.to || "2099-12-31";
      const all = (await api("/api/campaigns")).campaigns, byId = new Map(all.map((c) => [c.id, c]));
      return {
        district: d.name,
        campaigns: all.filter((c) => c.status !== "cancelled" && c.districts.includes(d.code) && c.end >= from && c.start <= to).map((c) => ({ ...show(c), ...underway(c, boot.today) })),
        emergencies: alertsOf(boot, d.code),
        overlaps: (await api("/api/overlaps")).overlaps.filter((o) => o.districts.includes(d.code) && o.end >= from && o.start <= to)
          .map((o) => ({ type: o.type, campaigns: [o.a, o.b].map((id) => byId.get(id)?.name), reason: o.reason, decision: o.decision, note: o.note, jointRound: o.joint.length > 0 })),
      };
    },
  },
  check_dates: {
    description: "Checks whether a planned campaign would clash with, or could be combined with, others in a district. Suggests the nearest clear dates. Saves nothing.",
    inputSchema: { type: "object", properties: { district, category: { ...text, description: "For example Polio or Vitamin A" }, start: day, end: day }, required: ["district", "category", "start", "end"] },
    run: async ({ district: name, category, start, end }) => {
      const boot = await api("/api/bootstrap");
      if (![start, end].every((v) => /^\d{4}-\d{2}-\d{2}$/.test(v)) || end < start) throw new Error("Give start and end as YYYY-MM-DD, with the end on or after the start");
      return api("/api/check", { districts: [findDistrict(boot, name).code], category, start, end });
    },
  },
  find_free_dates: {
    description: "Finds the next dates in a district with no other campaign on them or close to them. Saves nothing.",
    inputSchema: { type: "object", properties: { district, days: { type: "integer", minimum: 1, maximum: MAX_DAYS, description: "How many days in a row are needed. 5 if not given" }, from: { ...day, description: "Earliest day, YYYY-MM-DD. Tomorrow if not given" } }, required: ["district"] },
    run: async ({ district: name, days = 5, from }) => {
      const boot = await api("/api/bootstrap"), d = findDistrict(boot, name);
      if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) throw new Error(`Give days as a whole number from 1 to ${MAX_DAYS}`);
      if (from !== undefined && !isDay(from)) throw new Error("Give from as YYYY-MM-DD");
      const { answers: [found] } = (await api("/api/ask/run", { forms: [{ kind: "checks", checks: [{ check: "free", district: d.code, days, start: from }] }] })).replies[0];
      return { district: d.name, days, free: found.free ?? null, answer: found.text };
    },
  },
  list_open_clashes: {
    description: "Lists clashes between campaigns that are not over and still need a decision or a date change, soonest first. For one district, or for all of them.",
    inputSchema: { type: "object", properties: { district } },
    run: async ({ district: name }) => {
      const boot = await api("/api/bootstrap"), d = name === undefined ? null : findDistrict(boot, name), places = new Map(boot.districts.map((x) => [x.code, x.name]));
      const byId = new Map((await api("/api/campaigns")).campaigns.map((c) => [c.id, c]));
      // The same reading as the Overlaps page: "needs a date change" makes it a clash, and a joint round settles only its own districts
      const isOpen = (o) => (o.decision === "clash" || o.type === "clash") && o.decision !== "dismissed" && !(d ? o.joint.includes(d.code) : o.settled);
      const clashes = (await api("/api/overlaps")).overlaps.filter((o) => o.end >= boot.today && (!d || o.districts.includes(d.code)) && isOpen(o)).sort((a, b) => a.start.localeCompare(b.start));
      return {
        district: d?.name ?? "All districts", count: clashes.length,
        clashes: clashes.map((o) => ({ districts: o.districts.map((x) => places.get(x) || x), campaigns: [o.a, o.b].map((id) => show(byId.get(id))), reason: o.reason, state: o.waiting ? "A date change was agreed, but the dates have not changed yet" : "No decision yet" })),
      };
    },
  },
  emergency_alerts: {
    description: "Lists open emergency alerts, such as an outbreak or a flood, and the campaigns running there or starting within 60 days. For one district, or for all of them.",
    inputSchema: { type: "object", properties: { district } },
    run: async ({ district: name }) => {
      const boot = await api("/api/bootstrap"), d = name === undefined ? null : findDistrict(boot, name);
      return { district: d?.name ?? "All districts", alerts: alertsOf(boot, d?.code), ...(await runSteps([{ check: "emergencies", ...(d ? { district: d.code } : {}) }])).answers[0] };
    },
  },
  past_results: {
    description: "How earlier campaigns went, weakest first: the share of people reached by campaign type, or by district when one is given. Sums over all organisations. Results of single organisations are private and need a sign-in on the calendar itself.",
    inputSchema: { type: "object", properties: { district } },
    run: async ({ district: name }) => (await runSteps([{ check: "results", ...(name === undefined ? {} : { district: findDistrict(await api("/api/bootstrap"), name).code }) }])).answers[0],
  },
  run_plan: {
    description: "Answers questions that the other tools cannot, in up to 5 steps. A step can use what earlier ones found. For example, when is the busiest district free next: [{check: count, measure: campaigns, for_each: district, order: most, take: 1}, {check: free, use: [1], days: 5}]. Which districts have polio but no vitamin A: count Polio for_each district at_least 1, the same for Vitamin A, then {check: sets, op: but_not, a: 1, b: 2}. Clash rules are the calendar's own. Saves nothing.",
    inputSchema: { type: "object", properties: { steps: { type: "array", minItems: 1, maxItems: 5, items: { type: "object", properties: STEP, required: ["check"] } } }, required: ["steps"] },
    run: ({ steps }) => runSteps(steps),
  },
};

const answer = async ({ method, params }) => {
  if (method === "initialize") return { protocolVersion: params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "campaign-calendar", version: "0.1.0" } };
  if (method === "ping") return {};
  if (method === "tools/list") return { tools: Object.entries(tools).map(([name, { description, inputSchema }]) => ({ name, description, inputSchema })) };
  if (method === "tools/call" && Object.hasOwn(tools, params?.name)) {
    try { return { content: [{ type: "text", text: JSON.stringify(await tools[params.name].run(params.arguments || {})) }] }; } catch (e) { return { isError: true, content: [{ type: "text", text: e.message }] }; }
  }
  throw Object.assign(new Error(`Unknown request: ${method}`), { code: -32601 });
};
createInterface({ input: process.stdin }).on("line", async (line) => {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (message.id === undefined) return; // a notification needs no answer
  const reply = await answer(message).then((result) => ({ result }), (e) => ({ error: { code: e.code || -32603, message: e.message } }));
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: message.id, ...reply })}\n`);
});
