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
const show = (c) => ({ name: c.name, organisation: c.org, category: c.category, start: c.start, end: c.end, status: c.status, source: c.source });

const tools = {
  whats_coming: {
    description: "Lists health campaigns running or coming to a district, with any overlaps between them.",
    inputSchema: { type: "object", properties: { district, from: day, to: day }, required: ["district"] },
    run: async (input) => {
      const boot = await api("/api/bootstrap"), d = findDistrict(boot, input.district);
      const from = input.from || boot.today, to = input.to || "2099-12-31";
      const all = (await api("/api/campaigns")).campaigns, byId = new Map(all.map((c) => [c.id, c]));
      return {
        district: d.name,
        campaigns: all.filter((c) => c.status !== "cancelled" && c.districts.includes(d.code) && c.end >= from && c.start <= to).map(show),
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
