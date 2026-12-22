import { addDays, addMonths, inRange, layoutWeek, monthWeeks, startOfWeek } from "./layout.js";

const TABS = [["calendar", "Calendar"], ["district", "My district"], ["overlaps", "Overlaps"], ["load", "District load"], ["impact", "Impact"]];
const FILTERS = ["district", "category", "source", "status", "from", "to"];
const MAX_LANES = 4;
const HEAVY_WEEK = 3; // this many campaigns in one district in one week is worth a look

const narrow = matchMedia("(max-width: 40rem)");

let boot, campaigns = [], overlaps = [];
const state = { tab: "calendar", month: null };

/* ---------- helpers ---------- */
const $ = (id) => document.getElementById(id);
/** Builds an element. Text always goes in as text, never as HTML, because partners write it. */
const el = (tag, props = {}, ...children) => {
  const node = document.createElement(tag);
  Object.entries(props).forEach(([k, v]) => {
    if (v === undefined || v === null || v === false) return;
    if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (k === "class") node.className = v;
    else if (k === "value") node.value = v;
    else node.setAttribute(k, v === true ? "" : v);
  });
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
};
const api = async (method, path, body) => {
  const res = await fetch(path, { method, headers: body ? { "content-type": "application/json" } : {}, body: body && JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || "The server could not be reached");
  return data;
};
let toastTimer;
const toast = (message) => { $("toast").textContent = message; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $("toast").textContent = ""; }, 6000); };
const fmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const fmtShort = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const date = (day) => fmt.format(new Date(day));
const range = (a, b) => (a === b ? date(a) : `${date(a)} – ${date(b)}`);
const districtName = (code) => boot.districts.find((d) => d.code === code)?.name || code;
const places = (codes) => (codes.length === 0 ? "District not set yet" : codes.length === boot.districts.length ? `All ${codes.length} districts` : codes.length > 4 ? `${codes.slice(0, 3).map(districtName).join(", ")} and ${codes.length - 3} more` : codes.map(districtName).join(", "));
const sourceKind = (c) => (c.source === "HCM" ? "hcm" : "partner");
const byId = (id) => campaigns.find((c) => c.id === id);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const typeLabel = { clash: "Clash", combine: "Chance to combine" };

/** Campaigns that match the filters. District load leaves out the dates, because its weeks are fixed. */
const visible = ({ dates = true } = {}) => campaigns.filter((c) => (state.status ? c.status === state.status : c.status !== "cancelled")
  && (!state.district || c.districts.includes(state.district)) && (!state.category || c.category === state.category)
  && (!state.source || sourceKind(c) === state.source) && (!dates || ((!state.from || c.end >= state.from) && (!state.to || c.start <= state.to))));
/** With a district chosen, only what happens there counts as an overlap. */
const isHere = (o) => !state.district || o.districts.includes(state.district);
const overlapsOf = (c) => overlaps.filter((o) => o.a === c.id || o.b === c.id);
const visibleOverlaps = () => { const ids = new Set(visible().map((c) => c.id)); return overlaps.filter((o) => (ids.has(o.a) || ids.has(o.b)) && isHere(o)); };

/* The view and filters live in the address, so any view can be shared as a link */
const readHash = () => {
  const p = new URLSearchParams(location.hash.slice(1));
  state.tab = TABS.some(([id]) => id === p.get("tab")) ? p.get("tab") : p.get("district") && !p.get("tab") ? "district" : "calendar";
  state.month = /^\d{4}-(0[1-9]|1[0-2])$/.test(p.get("month")) ? p.get("month") : boot.today.slice(0, 7);
  FILTERS.forEach((k) => { state[k] = p.get(k) || ""; });
};
const go = (changes) => {
  Object.assign(state, changes);
  const p = new URLSearchParams({ tab: state.tab });
  if (state.month !== boot.today.slice(0, 7)) p.set("month", state.month);
  FILTERS.forEach((k) => state[k] && p.set(k, state[k]));
  history.replaceState(null, "", `#${p}`);
  render();
};
const refresh = async () => {
  const [b, c, o] = await Promise.all([api("GET", "/api/bootstrap"), api("GET", "/api/campaigns"), api("GET", "/api/overlaps")]);
  boot = b; campaigns = c.campaigns; overlaps = o.overlaps;
};

/* ---------- dialog and forms ---------- */
const openDialog = (title, ...content) => {
  const d = $("dialog");
  d.replaceChildren(el("div", { class: "dialog-head" }, el("h2", { id: "dialog-title" }, title), el("button", { type: "button", class: "icon", "aria-label": "Close", onclick: () => d.close() }, "×")), ...content.filter(Boolean));
  if (d.open) d.querySelector(".icon").focus();
  else d.showModal();
};
const field = (label, control, hint) => el("label", { class: "field" }, el("span", {}, label), control, hint && el("small", { class: "muted" }, hint));
const select = (options, value, props = {}) => {
  const s = el("select", props, options.map(([v, text]) => el("option", { value: v }, text)));
  s.value = value ?? "";
  return s;
};
/** Runs a form's action, keeps the button from being pressed twice, and shows errors in place. */
const form = (fields, submitText, action) => {
  const error = el("p", { class: "error", role: "alert" });
  const button = el("button", { class: "primary" }, submitText);
  return el("form", { onsubmit: async (e) => {
    e.preventDefault();
    error.textContent = "";
    button.disabled = true;
    try { await action(e.target); } catch (x) { error.textContent = x.message; } finally { button.disabled = false; }
  } }, fields, error, button);
};

const signInDialog = (then) => {
  const done = async (message) => { await refresh(); render(); toast(message); if (then) then(); else $("dialog").close(); };
  openDialog("Sign in or join",
    el("p", {}, "Viewing needs no account. To add campaigns, your organisation needs an access code."),
    el("div", { class: "two" },
      form([el("h3", {}, "Sign in"), field("Organisation", el("input", { name: "name", required: true, autocomplete: "organization" })), field("Access code", el("input", { name: "code", type: "password", required: true, autocomplete: "current-password" }))], "Sign in", async (f) => {
        await api("POST", "/api/login", { name: f.name.value, code: f.code.value });
        await done("Signed in");
      }),
      form([el("h3", {}, "New here? Join in one step"), field("Organisation name", el("input", { name: "name", required: true, minlength: 2, maxlength: 80 }))], "Get an access code", async (f) => {
        const { code, org } = await api("POST", "/api/join", { name: f.name.value });
        await refresh(); render();
        openDialog(`Welcome, ${org.name}`, el("p", {}, "Save this access code. It is shown only once, and your colleagues need it to sign in."), el("p", { class: "code" }, code), el("button", { class: "primary", onclick: () => (then ? then() : $("dialog").close()) }, "I have saved it"));
      })));
};
const needOrg = (action) => (boot.org ? action() : signInDialog(action));

const campaignDialog = (existing = null, preset = {}) => {
  const c = existing || { status: "planned", start: addDays(boot.today, 30), end: addDays(boot.today, 34), districts: state.district ? [state.district] : [], ...preset };
  const result = el("div", { class: "check", "aria-live": "polite" });
  const search = el("input", { type: "search", placeholder: "Find a district", "aria-label": "Find a district" });
  const boxes = boot.districts.map((d) => el("label", { class: "tick" }, el("input", { type: "checkbox", name: "districts", value: d.code, checked: c.districts.includes(d.code) }), d.name));
  search.addEventListener("input", () => boxes.forEach((b) => { b.hidden = !b.textContent.toLowerCase().includes(search.value.trim().toLowerCase()); }));
  const read = (f) => ({ name: f.name.value, category: f.category.value, start: f.start.value, end: f.end.value, status: f.status.value, source: f.source.value, districts: [...f.querySelectorAll("[name=districts]:checked")].map((x) => x.value) });

  let checkNumber = 0, timer;
  const check = async () => {
    const mine = ++checkNumber, input = read(node);
    if (!input.districts.length || !input.start || !input.end) return result.replaceChildren(el("p", { class: "muted" }, "Choose districts and dates to see what else is planned."));
    const { overlaps: found, suggestion } = await api("POST", "/api/check", { ...input, id: existing?.id }).catch(() => ({ overlaps: [], suggestion: null }));
    if (mine !== checkNumber) return; // a newer answer is on its way
    result.replaceChildren(
      found.length ? el("strong", {}, `${plural(found.length, "campaign")} within ${boot.windowDays} days in these districts`) : el("strong", { class: "clear" }, "No overlap on these dates"),
      el("ul", {}, found.slice(0, 5).map((o) => el("li", {}, el("span", { class: `tag ${o.type}` }, typeLabel[o.type]), ` ${o.other.name} (${o.other.org}), ${range(o.other.start, o.other.end)}. ${o.reason}`))),
      suggestion ? el("button", { type: "button", onclick: () => { node.start.value = suggestion.start; node.end.value = suggestion.end; check(); } }, `Use the nearest clear dates: ${range(suggestion.start, suggestion.end)}`) : "");
  };
  const node = form([
    field("Campaign name", el("input", { name: "name", value: c.name, required: true, maxlength: 120 })),
    field("Category", el("input", { name: "category", value: c.category, required: true, list: "categories", maxlength: 80 }), "Pick one or type your own"),
    el("datalist", { id: "categories" }, boot.categories.map((x) => el("option", { value: x }))),
    el("div", { class: "two" }, field("Start date", el("input", { name: "start", type: "date", value: c.start, required: true })), field("End date", el("input", { name: "end", type: "date", value: c.end, required: true }))),
    el("fieldset", {}, el("legend", {}, "Districts"), search, el("div", { class: "ticks" }, boxes)),
    result,
    el("div", { class: "two" }, field("Status", select(boot.statuses.map((s) => [s, s[0].toUpperCase() + s.slice(1)]), c.status, { name: "status" })), field("Planned in (tool)", el("input", { name: "source", value: c.source || "Manual entry", maxlength: 60 }), "For example DHIS2 or a spreadsheet")),
  ], existing ? "Save changes" : "Add campaign", async (f) => {
    const saved = await api(existing ? "PUT" : "POST", `/api/campaigns${existing ? `/${existing.id}` : ""}`, read(f));
    await refresh();
    $("dialog").close();
    go({ month: f.start.value.slice(0, 7) });
    toast(saved.result === "unchanged" ? "Nothing had changed" : existing ? "Changes saved" : "Campaign added. Everyone can see it now.");
  });
  node.addEventListener("input", (e) => { if (e.target !== search) { clearTimeout(timer); timer = setTimeout(check, 250); } });
  openDialog(existing ? "Edit campaign" : "Add a campaign", node);
  check();
};

const importDialog = () => {
  const report = el("div", { "aria-live": "polite" });
  let csv = "";
  const save = el("button", { class: "primary", hidden: true, onclick: async () => {
    save.disabled = true;
    try {
      const r = await api("POST", "/api/import", { csv, save: true });
      await refresh(); render(); $("dialog").close();
      toast(`Import finished: ${r.created} added, ${r.updated} updated, ${r.unchanged} unchanged`);
    } catch (e) { report.replaceChildren(el("p", { class: "error" }, e.message)); } finally { save.disabled = false; }
  } });
  const file = el("input", { type: "file", accept: ".csv,text/csv", onchange: async () => {
    save.hidden = true;
    if (!file.files[0]) return;
    csv = await file.files[0].text();
    try {
      const r = await api("POST", "/api/import", { csv });
      report.replaceChildren(el("p", {}, `${r.valid} of ${plural(r.total, "row")} can be imported.`), el("ul", {}, r.errors.slice(0, 20).map((x) => el("li", {}, `Line ${x.line}${x.name ? ` (${x.name})` : ""}: ${x.errors.join(". ")}`))), r.errors.length > 20 ? el("p", {}, `And ${r.errors.length - 20} more rows with problems.`) : "");
      save.textContent = r.errors.length ? `Import the ${plural(r.valid, "good row")}` : `Import ${plural(r.valid, "row")}`;
      save.hidden = r.valid === 0;
    } catch (e) { report.replaceChildren(el("p", { class: "error" }, e.message)); }
  } });
  openDialog("Import a spreadsheet",
    el("p", {}, "In Excel or Google Sheets, save the sheet as CSV. Separate several districts with a semicolon. Importing the same file again updates your campaigns instead of adding copies."),
    el("p", {}, el("a", { href: "/api/template.csv" }, "Download the template")), field("CSV file", file), report, save);
};

const feedUrl = () => { const p = new URLSearchParams(); if (state.district) p.set("district", state.district); if (state.category) p.set("category", state.category); return `${boot.publicUrl}/calendar.ics${p.size ? `?${p}` : ""}`; };
const shareDialog = () => {
  const url = feedUrl();
  const local = /\/\/(localhost|127\.)/.test(url);
  openDialog("Follow without logging in",
    el("p", {}, state.district ? `Campaigns and overlaps in ${districtName(state.district)} appear in your own calendar and stay up to date.` : "All campaigns appear in your own calendar and stay up to date. Choose a district first to follow only that one, with its overlaps."),
    el("div", { class: "row" }, el("a", { class: "button", href: url.replace(/^https?:/, "webcal:") }, "Open in Outlook or Apple Calendar"), el("a", { class: "button", href: url }, "Download .ics file")),
    field("Feed address, for Google Calendar: Other calendars, From URL", el("input", { readonly: true, value: url, onfocus: (e) => e.target.select() })),
    local && el("p", { class: "muted" }, "This server runs on your own computer, so Google Calendar cannot reach the address. The download works."),
    boot.emailEnabled ? form([el("h3", {}, "Or get email alerts"), field("Email", el("input", { name: "email", type: "email", required: true, autocomplete: "email" })), field("District", select([["", "Choose a district"], ...boot.districts.map((d) => [d.code, d.name])], state.district, { name: "district", required: true }))], "Send me alerts", async (f) => {
      await api("POST", "/api/subscriptions", { email: f.email.value, district: f.district.value });
      f.replaceChildren(el("p", { class: "clear" }, "Check your inbox and confirm. Alerts start after that."));
    }) : el("p", { class: "muted" }, "Email alerts are not set up on this server."));
};

const detailsDialog = (c) => {
  const related = overlapsOf(c);
  const here = related.filter(isHere), elsewhere = related.filter((o) => !isHere(o));
  openDialog(c.name,
    el("dl", {}, [["Organisation", c.org], ["Category", c.category], ["Dates", range(c.start, c.end)], ["Districts", c.districts.length > 4 ? c.districts.map(districtName).join(", ") : c.districts.length ? places(c.districts) : "Not set yet, so overlaps cannot be checked."], ["Status", c.status], ["Planned in", c.source], ["Last updated", date(new Date(c.updated).toISOString().slice(0, 10))]].flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, v)])),
    related.length > 0 && el("h3", {}, state.district ? `${plural(here.length, "overlap")} in ${districtName(state.district)}` : plural(related.length, "overlap")),
    el("ul", { class: "cards" }, here.map(overlapCard)),
    elsewhere.length > 0 && el("details", {}, el("summary", {}, `${plural(elsewhere.length, "overlap")} in other districts`), el("ul", { class: "cards" }, elsewhere.map(overlapCard))),
    el("div", { class: "row" },
      el("button", { class: "primary", onclick: () => needOrg(() => campaignDialog(null, { start: c.start, end: c.end, districts: c.districts })) }, "Add another on these dates"),
      boot.org?.id === c.orgId && el("button", { onclick: () => campaignDialog(c) }, "Edit"),
      c.source === "HCM" && el("span", { class: "muted" }, "Read from HCM. Change it there.")));
};

/* ---------- views ---------- */
/** One colour or symbol with its meaning. They stay together when the line wraps. */
const keyItem = (kind, text) => el("span", {}, el("i", { class: kind }), text);
const nameLink = (c) => el("button", { class: "link", onclick: () => detailsDialog(c) }, c.name);
const overlapGuide = () => el("p", { class: "muted" }, "Clash: the same people could be reached twice, or the same health workers are needed. Chance to combine: the two could be delivered together. These are suggestions. The organisations decide.",
  boot.org && " Your decision is shown to everyone. It does not change either campaign's dates.");
const overlapCard = (o) => {
  const a = byId(o.a), b = byId(o.b);
  if (!a || !b) return null;
  const type = ["clash", "combine"].includes(o.decision) ? o.decision : o.type;
  const canDecide = boot.org && (boot.org.role === "coordinator" || [a.orgId, b.orgId].includes(boot.org.id));
  const decide = (decision) => async (e) => {
    e.target.disabled = true;
    try { await api("POST", "/api/overlaps/decision", { key: o.key, decision, note: e.target.closest("li").querySelector("input").value }); await refresh(); $("dialog").close(); render(); toast("Decision saved"); } catch (x) { e.target.disabled = false; toast(x.message); }
  };
  return el("li", { class: `card ${o.decision === "dismissed" ? "quiet" : type}` },
    el("div", { class: "row" }, el("span", { class: `tag ${type}` }, typeLabel[type]), el("strong", {}, places([...o.districts].sort((x, y) => (y === state.district) - (x === state.district))))),
    el("p", {}, nameLink(a), ` (${a.org}), ${range(a.start, a.end)}`, el("br"), nameLink(b), ` (${b.org}), ${range(b.start, b.end)}`),
    el("p", { class: "muted" }, o.reason),
    o.decision && el("p", {}, `Decided by ${o.decidedBy}: ${o.decision === "dismissed" ? "no action needed" : typeLabel[o.decision].toLowerCase()}${o.note ? `. “${o.note}”` : ""}`),
    canDecide && el("div", { class: "row" }, el("input", { placeholder: "Note (optional)", "aria-label": "Note", maxlength: 300 }), el("button", { onclick: decide("combine") }, "Combine"), el("button", { onclick: decide("clash") }, "Treat as clash"), el("button", { onclick: decide("dismissed") }, "No action needed")));
};
const campaignCard = (c) => el("li", { class: `card ${sourceKind(c)}` }, nameLink(c), el("p", {}, `${range(c.start, c.end)} · ${c.category}`), el("p", { class: "muted" }, `${c.org} · ${c.status} · ${places(c.districts)}`));

const views = {
  calendar: () => {
    const list = visible();
    const weeks = monthWeeks(state.month);
    const monthName = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${state.month}-01`));
    const dayDialog = (day) => {
      const here = inRange(list, day, day);
      openDialog(date(day), here.length ? el("ul", { class: "cards" }, here.map(campaignCard)) : el("p", {}, "No campaigns on this day."), day > boot.today && el("button", { class: "primary", onclick: () => needOrg(() => campaignDialog(null, { start: day, end: addDays(day, 4) })) }, "Add a campaign from this day"));
    };
    return [
      el("div", { class: "row month" }, el("button", { "aria-label": "Previous month", onclick: () => go({ month: addMonths(state.month, -1) }) }, "‹"), el("h2", { "aria-live": "polite" }, monthName), el("button", { "aria-label": "Next month", onclick: () => go({ month: addMonths(state.month, 1) }) }, "›"), el("button", { onclick: () => go({ month: boot.today.slice(0, 7) }) }, "Today"),
        el("span", { class: "legend" }, keyItem("hcm", "HCM campaign"), keyItem("partner", "Partner campaign"), keyItem("planned", "Dashed: not confirmed yet"), el("span", {}, "⚠ Clash, no decision yet"))),
      !inRange(list, `${state.month}-01`, addDays(`${addMonths(state.month, 1)}-01`, -1)).length && el("p", {}, FILTERS.some((k) => state[k]) ? "No campaigns this month match the filters." : "No campaigns this month."),
      el("div", { class: "grid" }, el("div", { class: "weekdays", "aria-hidden": "true" }, ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => el("span", {}, d))), weeks.map((week) => {
        const { bars, hidden } = layoutWeek(list, week, MAX_LANES);
        const row = el("div", { class: "week" });
        week.forEach((day, i) => {
          const b = el("button", { class: `day${day.startsWith(state.month) ? "" : " outside"}${day === boot.today ? " today" : ""}`, "aria-label": `${date(day)}, ${plural(inRange(list, day, day).length, "campaign")}`, onclick: () => dayDialog(day) }, el("span", {}, String(Number(day.slice(8)))));
          b.style.gridColumn = i + 1; row.append(b);
        });
        bars.forEach(({ campaign, lane, from, span }) => {
          const flagged = overlapsOf(campaign).some((o) => isHere(o) && o.type === "clash" && !o.decision);
          const b = el("button", { class: `bar ${sourceKind(campaign)} ${campaign.status}`, title: `${campaign.name} (${campaign.org})`, "aria-label": `${campaign.name}, ${campaign.org}, ${range(campaign.start, campaign.end)}${flagged ? ", has a clash" : ""}`, onclick: () => detailsDialog(campaign) }, `${flagged ? "⚠ " : ""}${campaign.name}`);
          b.style.gridColumn = `${from + 1} / span ${span}`; b.style.gridRow = lane + 2; row.append(b);
        });
        hidden.forEach((n, i) => { if (n) { const b = el("button", { class: "more", "aria-label": `${n} more on ${date(week[i])}`, onclick: () => dayDialog(week[i]) }, narrow.matches ? `+${n}` : `+${n} more`); b.style.gridColumn = i + 1; b.style.gridRow = MAX_LANES + 2; row.append(b); } });
        return row;
      })),
    ];
  },
  district: () => {
    if (!state.district) return [el("h2", {}, "What is coming to my district?"), el("p", {}, `Choose your district to see its campaigns and overlaps, and to get alerts ${boot.emailEnabled ? "by email or " : ""}in your own calendar. No login needed.`), field("District", select([["", "Choose a district"], ...boot.districts.map((d) => [d.code, d.name])], "", { onchange: (e) => go({ district: e.target.value }) }))];
    const upcoming = visible().filter((c) => c.end >= boot.today).sort((a, b) => a.start.localeCompare(b.start));
    const flagged = visibleOverlaps().filter((o) => o.end >= boot.today && o.decision !== "dismissed");
    return [el("h2", {}, `What is coming to ${districtName(state.district)}`), el("p", {}, `${plural(upcoming.length, "campaign")} and ${plural(flagged.length, "overlap")} ahead.`), el("button", { class: "primary", onclick: shareDialog }, "Tell me about changes"),
      el("div", { class: "columns" }, el("section", {}, el("h3", {}, "Campaigns"), upcoming.length ? el("ul", { class: "cards" }, upcoming.map(campaignCard)) : el("p", {}, "No upcoming campaigns match.")), el("section", {}, el("h3", {}, "Overlaps to look at"), flagged.length > 0 && overlapGuide(), flagged.length ? el("ul", { class: "cards" }, flagged.map(overlapCard)) : el("p", {}, "None.")))];
  },
  overlaps: () => {
    const list = visibleOverlaps().filter((o) => o.end >= boot.today).sort((x, y) => Boolean(x.decision) - Boolean(y.decision) || x.start.localeCompare(y.start));
    const open = list.filter((o) => !o.decision);
    return [el("h2", {}, "Campaigns that meet in the same district"), el("p", {}, `Within ${boot.windowDays} days of each other. ${plural(open.filter((o) => o.type === "clash").length, "open clash").replace("clashs", "clashes")}, ${plural(open.filter((o) => o.type === "combine").length, "open chance")} to combine.`), overlapGuide(), !boot.org && el("p", { class: "muted" }, "Sign in to record a decision on your own campaigns."), list.length ? el("ul", { class: "cards wide" }, list.slice(0, 100).map(overlapCard)) : el("p", {}, "No overlaps match these filters."), list.length > 100 && el("p", {}, `Showing the first 100 of ${list.length}. Filter by district to see fewer.`)];
  },
  load: () => {
    const first = startOfWeek(boot.today);
    const weeks = Array.from({ length: 12 }, (_, i) => addDays(first, i * 7));
    const list = visible({ dates: false });
    const rows = boot.districts.filter((d) => !state.district || d.code === state.district).map((d) => ({ d, counts: weeks.map((w) => inRange(list, w, addDays(w, 6)).filter((c) => c.districts.includes(d.code)).length) })).sort((a, b) => Math.max(...b.counts) - Math.max(...a.counts) || a.d.name.localeCompare(b.d.name));
    return [el("h2", {}, "How much is happening at once"), el("p", {}, `Campaigns per district in each week. Weeks with ${HEAVY_WEEK} or more are marked, because routine care suffers when campaigns pile up.`),
      el("div", { class: "scroll", tabindex: 0, role: "region", "aria-label": "Campaigns per district and week" }, el("table", {}, el("thead", {}, el("tr", {}, el("th", { scope: "col" }, "District"), weeks.map((w) => el("th", { scope: "col" }, fmtShort.format(new Date(w)))))), el("tbody", {}, rows.map(({ d, counts }) => el("tr", {}, el("th", { scope: "row" }, el("button", { class: "link", onclick: () => go({ tab: "district", district: d.code }) }, d.name)), counts.map((n) => el("td", { class: n >= HEAVY_WEEK ? "heavy" : n ? "some" : "" }, n ? String(n) : "·"))))))),
      el("p", { class: "legend key" }, keyItem("heavy", `Red: ${HEAVY_WEEK} or more campaigns that week`), keyItem("some", "Light blue: fewer than that"), keyItem("none", "White: none")),
      (state.category || state.source || state.status) && el("p", { class: "muted" }, "Counting only campaigns that match the filters.")];
  },
  impact: () => {
    const box = el("dl", { class: "metrics" }, "Loading…");
    api("GET", "/api/metrics").then((m) => box.replaceChildren(...[
      [m.partnersActive, "partner organisations with campaigns"], [`${m.outsideHcmPercent}%`, `of ${m.campaigns} campaigns come from outside HCM`], [`${m.freshPercent}%`, `of partner campaigns added or updated in the last ${m.freshDays} days`],
      [`${m.overlapsActedBeforeStart} of ${m.overlapsFlagged}`, "overlaps acted on before the campaigns met: a decision recorded, or a campaign moved or cancelled"], [m.icsDownloads, "calendar feed downloads and refreshes"], [m.emailSubscribers, "email subscribers"], [m.alertsSent, "alert emails sent"], [m.imports, "spreadsheet imports"],
    ].map(([n, label]) => el("div", {}, el("dt", {}, label), el("dd", {}, String(n)))))).catch((e) => box.replaceChildren(e.message));
    return [el("h2", {}, "Is the calendar being used?"), el("p", {}, "Partners will keep their campaigns here only if it helps them straight away. These numbers test that."), box];
  },
};

/* ---------- page ---------- */
/** Redrawing replaces every control. Finds the new copy of the focused one, so keyboard users keep their place. */
const rememberFocus = () => {
  const active = document.activeElement;
  const area = active?.closest?.("#account, #tabs, #filters, #view");
  if (!area || active === area) return () => {};
  const nameOf = (e) => e.getAttribute("aria-label") || (e.closest("label") || e).firstChild?.textContent;
  const name = nameOf(active);
  const alike = () => [...area.querySelectorAll(active.tagName)].filter((e) => nameOf(e) === name);
  const position = alike().indexOf(active);
  return () => (alike()[position] || $("view")).focus({ preventScroll: true });
};
const render = () => {
  const restoreFocus = rememberFocus();
  const wasOpen = $("filters").querySelector("details")?.open;
  const { hcm } = boot;
  $("source").textContent = hcm.live ? (hcm.error ? `${hcm.error}. Showing the last good copy.` : hcm.lastSync ? `HCM campaigns are live. Last read ${new Date(hcm.lastSync).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.` : "Reading campaigns from HCM…") : "Sample HCM data. Not connected to an HCM server.";
  $("account").replaceChildren(...(boot.org ? [el("span", {}, boot.org.name), el("button", { onclick: async () => { await api("POST", "/api/logout", {}); await refresh(); render(); } }, "Sign out")] : [el("button", { onclick: () => signInDialog() }, "Sign in or join")]),
    el("button", { onclick: () => needOrg(importDialog) }, "Import"), el("button", { onclick: shareDialog }, "Follow"), el("button", { class: "primary", onclick: () => needOrg(() => campaignDialog()) }, "Add campaign"));
  $("tabs").replaceChildren(...TABS.map(([id, label]) => el("button", { "aria-current": state.tab === id ? "page" : null, onclick: () => go({ tab: id }) }, label)));
  const pick = (key, label, options) => field(label, select([["", "All"], ...options], state[key], { onchange: (e) => go({ [key]: e.target.value }) }));
  const day = (key, label) => field(label, el("input", { type: "date", value: state[key], onchange: (e) => go({ [key]: e.target.value, ...(key === "from" && e.target.value ? { month: e.target.value.slice(0, 7) } : {}) }) }));
  $("filters").hidden = state.tab === "impact" || (state.tab === "district" && !state.district);
  const shown = state.tab === "load" ? FILTERS.filter((k) => !["from", "to"].includes(k)) : FILTERS;
  const controls = {
    district: () => pick("district", "District", boot.districts.map((d) => [d.code, d.name])),
    category: () => pick("category", "Category", [...new Set([...campaigns.map((c) => c.category), state.category].filter(Boolean))].sort().map((c) => [c, c])),
    source: () => pick("source", "Source", [["hcm", "HCM"], ["partner", "Partners"]]),
    status: () => pick("status", "Status", boot.statuses.map((s) => [s, s[0].toUpperCase() + s.slice(1)])),
    from: () => day("from", "From"), to: () => day("to", "To"),
  };
  const [first, ...others] = shown.map((k) => controls[k]());
  $("filters").replaceChildren(first, ...(narrow.matches ? [el("details", { open: wasOpen ?? shown.slice(1).some((k) => state[k]) }, el("summary", {}, "More filters"), el("div", { class: "row" }, others))] : others),
    shown.some((k) => state[k]) ? el("button", { onclick: () => go(Object.fromEntries(FILTERS.map((k) => [k, ""]))) }, "Clear filters") : "");
  $("view").replaceChildren(...views[state.tab]().filter(Boolean));
  restoreFocus();
};

try {
  await refresh();
  readHash();
  render();
  narrow.addEventListener("change", render);
  // The address holds the view, so this link cannot use it to jump
  document.querySelector(".skip").addEventListener("click", (e) => { e.preventDefault(); $("view").focus(); });
  $("dialog").addEventListener("close", () => { if (document.activeElement === document.body) $("view").focus({ preventScroll: true }); });
  addEventListener("hashchange", () => { readHash(); render(); });
  // Others add campaigns while this page is open. Do not redraw under someone who is typing.
  setInterval(async () => { if (document.hidden || $("dialog").open || /INPUT|SELECT/.test(document.activeElement?.tagName)) return; try { await refresh(); render(); } catch { /* next time */ } }, 60000);
} catch (e) {
  $("view").replaceChildren(el("p", { class: "error" }, `The calendar could not be loaded: ${e.message}`));
}
