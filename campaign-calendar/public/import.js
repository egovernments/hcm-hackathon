// The Import page: add a plan (a file, or a link to a sheet or an online calendar), check what was found, publish.
// The plan lives here, outside the page, so that signing in, another tab or a reload loses nothing.
import { el, empty, icon, notice, pageHead, tag, typeTile } from "./parts.js";

const KEPT = "import-plan", MAX_FILE_MB = 4, SHOWN_DISTRICTS = 3;
const fileText = (file) => new Promise((done, fail) => { const r = new FileReader(); r.onload = () => done(String(r.result).split(",")[1] ?? ""); r.onerror = () => fail(new Error("This file could not be opened")); r.readAsDataURL(file); });
const NEEDED = [["name", "Name"], ["category", "Category"], ["districts", "Districts"], ["start", "Start date"], ["end", "End date"], ["status", "Status"]], OPTIONAL = ["category", "status"];
const WORKED = { start: "start date", end: "end date", districts: "districts", category: "category" };

/** `app` is what the page needs from the rest of the calendar. */
export const createImport = (app) => {
  const { api, capital, date, form, field, go, plural, range, refresh, render, select, showLanded, showNew, signIn, toast, typeTag, districtName } = app;
  const root = el("div", { class: "importing" });
  let step = "add", plan = null, file = null, sheet = null, done = null;
  try { plan = JSON.parse(sessionStorage.getItem(KEPT)); if (plan) step = "check"; } catch { /* the browser keeps nothing */ }
  const keep = () => { try { if (plan && !plan.calendar) sessionStorage.setItem(KEPT, JSON.stringify(plan)); else sessionStorage.removeItem(KEPT); } catch { /* then a reload starts again */ } };
  const show = (next) => { step = next; draw(); scrollTo(0, 0); root.querySelector("h2")?.focus({ preventScroll: true }); };
  const again = () => { plan = null; file = null; sheet = null; done = null; keep(); show("add"); };

  const AT = { add: 0, columns: 0, sheet: 1, check: 1, done: 2 };
  const head = () => {
    const h = pageHead("Import campaigns", "Bring your plan from wherever you keep it. Nothing is published until you have checked it.");
    h.querySelector("h2").tabIndex = -1;
    return [h, el("ol", { class: "steps" }, ["Add your plan", "Check", "Published"].map((text, i) => el("li", { class: i < AT[step] || step === "done" ? "past" : i === AT[step] ? "now" : "", "aria-current": i === AT[step] ? "step" : null }, el("b", {}, i < AT[step] || step === "done" ? icon("check") : String(i + 1)), text)))];
  };
  const wayHead = (name, text) => el("h3", {}, el("span", { class: "stat-icon" }, icon(name)), text);

  const smallWay = (name, title, text, ...buttons) => el("section", { class: "way" }, wayHead(name, title), el("p", { class: "muted" }, text), el("div", { class: "row" }, buttons));

  /* ---------- 1: a file or a sheet ---------- */
  const found = (r) => {
    if (!r.rows.length) throw new Error("No campaigns were found. Check that the plan names places and dates.");
    plan = { name: file?.name ?? "your plan", more: Boolean(r.more), rows: r.rows.map((x) => ({ ...x, on: !x.over })) };
    file = null; keep();
    // Reading can take a while, and the person may have gone to another page
    if (root.isConnected) show("check"); else { step = "check"; draw(); toast("Your plan is ready to check. Open Import."); }
  };
  const openLink = async (url) => {
    const r = await api("POST", "/api/sheet", { url });
    if (r.kind !== "calendar") { sheet = { url, kind: "sheet", rows: r.rows }; return show("sheet"); }
    sheet = { url, kind: "calendar" };
    plan = { calendar: url, more: r.more, rows: r.rows };
    keep(); show("check");
  };
  const addStep = () => {
    const { planEnabled, org } = app.boot(), status = el("div", { "aria-live": "polite" });
    const input = el("input", { type: "file", accept: planEnabled ? ".xlsx,.csv,.docx,.pdf" : ".xlsx,.csv", onchange: () => { if (input.files[0]) read(input.files[0]); input.value = ""; } });
    let busy = false;
    const read = async (f) => {
      if (busy) return;
      if (f.size > MAX_FILE_MB * 1024 * 1024) return status.replaceChildren(notice("bad", `Choose a file under ${MAX_FILE_MB} MB.`));
      busy = true; input.disabled = true;
      status.replaceChildren(notice("info", el("span", { class: "reading" }, `Reading ${f.name}…`)));
      try {
        const data = await fileText(f), r = await api("POST", "/api/import/read", { file: data });
        file = { name: f.name, data, tables: r.tables };
        if (r.by === "table") { step = "columns"; if (root.isConnected) show("columns"); else { draw(); toast("Your plan needs one more answer. Open Import."); } } else found(r);
      } catch (e) { file = null; status.replaceChildren(notice("bad", e.message)); } finally { busy = false; input.disabled = false; }
    };
    const zone = el("div", { class: "zone" }, icon("upload"), el("strong", {}, "Drop your file here"), el("span", { class: "muted" }, "or"), el("label", { class: "button primary" }, input, "Choose a file"), el("span", { class: "muted" }, `${planEnabled ? "Excel, CSV, Word or PDF" : "Excel or CSV"}, up to ${MAX_FILE_MB} MB`));
    ["dragover", "dragleave", "drop"].forEach((type) => zone.addEventListener(type, (e) => {
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      zone.classList.toggle("over", type === "dragover");
      if (type === "drop" && e.dataTransfer.files[0]) read(e.dataTransfer.files[0]);
    }));
    const linked = org?.sheet;
    /** Both kinds of link work the same way. What is behind the link decides what it is, not the box it was typed in. */
    const linkForm = (kind, label, placeholder, hint) => {
      const typed = sheet?.kind === kind ? sheet.url : linked?.kind === kind ? linked.url : undefined;
      const look = form([field(label, el("input", { name: "url", type: kind === "sheet" ? "url" : "text", inputmode: "url", required: true, maxlength: 1000, placeholder, value: typed }), hint)], `Look at the ${kind}`, async (f) => {
        const url = f.url.value.trim();
        if (app.boot().org) return openLink(url);
        sheet = { url, kind };
        signIn(async () => { app.closeDialog(); draw(); try { await openLink(url); } catch (e) { toast(e.message); } });
      });
      look.querySelector("button").classList.remove("primary");
      return [linked && notice(linked.kind === kind ? "good" : "info", linked.kind === kind ? `Your ${kind} is linked. A new link replaces it.` : `A ${linked.kind === "calendar" ? "calendar" : "sheet"} is linked now. This link would replace it.`), look];
    };
    const more = (question, ...answer) => el("details", {}, el("summary", {}, question), el("ul", {}, answer.map((x) => el("li", {}, x))));
    return [
      el("div", { class: "ways" },
        el("section", { class: "way" }, wayHead("file", "Upload a file"), el("p", { class: "muted" }, "Best for a plan that is ready."), zone, status),
        el("section", { class: "way" }, wayHead("link", "Link a sheet"), el("p", { class: "muted" }, "Best for a plan that keeps changing. We read it every day."),
          linkForm("sheet", "Link to your sheet", "https://docs.google.com/spreadsheets/…", "Google Sheets, or a link to an Excel or CSV file"),
          el("p", { class: "muted" }, "Use the columns of our template. Anyone with the link must be able to view the sheet, so keep only the plan in it.")),
        el("section", { class: "way" }, wayHead("calendar", "Link your calendar"), el("p", { class: "muted" }, "Best if your campaigns are in Google Calendar, Outlook or your own site. We read it every day."),
          linkForm("calendar", "Link to your calendar", "https://….ics", "The address that ends in .ics"),
          more("Where do I find the link?", "Google Calendar: open the settings of that calendar and copy its address in iCal format.", "Outlook: Settings, Shared calendars, Publish a calendar, then copy the ICS link.", "Another calendar: look for “subscribe”, “iCal” or “ICS”."),
          el("p", { class: "muted" }, "You choose which events are campaigns. Your other events stay private."))),
      el("div", { class: "ways small" },
        smallWay("file", "No plan yet?", "Fill in our template in Excel, then upload it here.", el("a", { class: "button", href: "/api/template.csv" }, icon("download"), "Download template")),
        smallWay("calendar", "Only one campaign?", app.boot().askEnabled ? "Add it yourself, or tell Ask AI about it." : "Add it yourself. It takes a minute.", el("button", { type: "button", onclick: app.addOne }, icon("plus"), "Add campaign"), app.boot().askEnabled && el("button", { type: "button", onclick: app.askAI }, "Ask AI")),
        smallWay("link", "Your own planning system?", "Connect it, and your campaigns arrive by themselves. This needs a developer.", el("a", { class: "button", href: "/connect" }, "See how to connect"))),
    ];
  };

  /* ---------- 1b: a file with its own column names ---------- */
  const columnsStep = (at = 0) => {
    const table = file.tables[at], chosen = Object.fromEntries(NEEDED.map(([k]) => [k, table.guess[k] ?? null])), error = el("p", { class: "error", role: "alert" });
    const next = el("button", { class: "primary", type: "button", onclick: async () => {
      const missing = NEEDED.filter(([k]) => chosen[k] === null && !OPTIONAL.includes(k)).map(([, label]) => label.toLowerCase());
      if (missing.length) { error.textContent = `Choose the column for: ${missing.join(", ")}.`; return; }
      next.disabled = true; error.textContent = "";
      try { found(await api("POST", "/api/import/read", { file: file.data, columns: { sheet: table.sheet, ...chosen } })); } catch (e) { error.textContent = e.message; } finally { next.disabled = false; }
    } }, "Continue");
    return [
      notice("info", el("strong", {}, `${file.name} has its own column names. `), "We matched them for you. Please check, and change any that is wrong."),
      file.tables.length > 1 && field("Sheet", select(file.tables.map((t, i) => [String(i), `${t.name} (${plural(t.count, "row")})`]), String(at), { onchange: (e) => draw(Number(e.target.value)) })),
      el("div", { class: "match" }, el("div", { "aria-hidden": "true" }, el("span", {}, "We need"), el("span", {}, "Column in your file"), el("span", {}, "First value in it")),
        NEEDED.map(([key, label]) => {
          const sample = el("span", { class: "muted" }), of = () => table.columns.find((c) => c.at === chosen[key]);
          const pick = select([["", OPTIONAL.includes(key) ? "Not in my file" : "Choose a column"], ...table.columns.map((c) => [String(c.at), c.title])], chosen[key] === null ? "" : String(chosen[key]), { "aria-label": label, onchange: () => { chosen[key] = pick.value === "" ? null : Number(pick.value); paint(); } });
          const paint = () => { sample.textContent = of() ? of().sample || "Empty" : ""; pick.classList.toggle("need", chosen[key] === null && !OPTIONAL.includes(key)); };
          paint();
          return el("div", {}, el("strong", {}, label), pick, sample);
        })),
      el("div", { class: "publish" }, error, next, el("button", { type: "button", onclick: again }, "Choose another file")),
    ];
  };

  /* ---------- 2: check ---------- */
  const groupOf = (r) => (!r.on ? "out" : r.errors.length ? "needs" : r.overlaps.some((o) => o.type === "clash") ? "clash" : "ready");
  const GROUPS = [["needs", "chat", "Needs your answer"], ["clash", "alert", "Clashes with another campaign"], ["ready", "check", "Ready"], ["out", "close", "Left out"]];
  const overlapLines = (r) => [r.overlaps.slice(0, 2).map((o) => el("p", {}, typeTag(o.type), ` ${o.other.name} (${o.other.org}), ${range(o.other.start, o.other.end)}. ${o.reason}`)), r.overlaps.length > 2 && el("p", { class: "muted" }, `And ${r.overlaps.length - 2} more.`)];
  let othersOpen = false;
  /** The rows under their headings. `rowOf` gives the element of a row. */
  const grouped = (rows, rowOf) => GROUPS.map(([key, name, title]) => { const list = rows.filter((r) => groupOf(r) === key); if (!list.length) return null;
    const box = el("div", { class: "plan-rows" }, list.map(rowOf)), heading = [icon(name), `${title} (${list.length})`];
    // A calendar can hold many meetings, so those stay folded until someone wants to see them
    if (key === "out" && plan?.calendar) return el("details", { class: "others", open: othersOpen, ontoggle: (e) => { othersOpen = e.target.open; } }, el("summary", { class: `group ${key}` }, heading), el("p", { class: "muted" }, "They look like meetings or private events. Tick one to make it a campaign. The others are not published."), box);
    return el("section", {}, el("h3", { class: `group ${key}` }, heading), box); });

  const checkStep = () => {
    const mine = plan, groups = el("div", {}), error = el("p", { class: "error", role: "alert" }), note = el("span", { class: "muted" }), news = el("p", { class: "unseen", role: "status" });
    const publish = el("button", { class: "primary", type: "button" });
    let number = 0, timer;
    const send = () => mine.rows.map((r) => ({ ...r.entry, line: r.line, districts: [...r.entry.districts, ...r.unknown], asNew: r.asNew, skip: !r.on, quote: r.quote, organiser: r.organiser, worked: r.worked }));
    const ready = () => mine.rows.filter((r) => r.on && !r.errors.length);
    const check = async () => {
      const turn = ++number;
      publish.disabled = true;
      try {
        const r = await api("POST", "/api/import", { rows: send() });
        if (turn !== number) return;
        r.rows.forEach((x, i) => Object.assign(mine.rows[i], { errors: x.errors, over: x.over, action: x.action, was: x.was, overlaps: x.overlaps, suggestion: x.suggestion }));
        error.textContent = "";
      } catch (e) { if (turn === number) error.textContent = e.message; }
      if (turn === number) { if (plan === mine) keep(); paintAll(); }
    };
    const later = () => { clearTimeout(timer); publish.disabled = true; timer = setTimeout(check, 300); };

    const rowOf = new Map(mine.rows.map((r) => {
      const e = r.entry, say = el("div", { class: "say", "aria-live": "polite" }), tile = el("span", {}), places = el("div", { class: "where" });
      const set = (key) => (ev) => { e[key] = ev.target.value; r.worked = r.worked.filter((w) => w !== key); later(); };
      const changed = () => { r.worked = r.worked.filter((w) => w !== "districts"); drawPlaces(); later(); };
      const name = el("input", { class: "called", value: e.name, maxlength: 120, "aria-label": "Name", placeholder: "Name", readonly: Boolean(mine.calendar), oninput: set("name") });
      const category = el("input", { value: e.category, maxlength: 80, list: "plan-categories", "aria-label": `Category of ${e.name}`, placeholder: "Category", oninput: set("category") });
      const first = el("input", { type: "date", value: e.start, "aria-label": `Start date of ${e.name}`, readonly: Boolean(mine.calendar), oninput: set("start") }), last = el("input", { type: "date", value: e.end, "aria-label": `End date of ${e.name}`, readonly: Boolean(mine.calendar), oninput: set("end") });
      const add = select([["", "Add a district"], ...app.boot().districts.map((d) => [d.code, d.name])], "", { "aria-label": `Add a district to ${e.name}`, onchange: () => { if (add.value && !e.districts.includes(add.value)) { e.districts = [...e.districts, add.value]; r.unknown = r.unknown.slice(1); changed(); } add.value = ""; } });
      const chip = (text, bad, off) => el("span", { class: `chip${bad ? " bad" : ""}` }, text, el("button", { type: "button", "aria-label": `Remove ${text}`, onclick: off }, icon("close")));
      let all = false;
      const drawPlaces = () => {
        const shown = all || e.districts.length <= SHOWN_DISTRICTS + 1 ? e.districts : e.districts.slice(0, SHOWN_DISTRICTS);
        places.replaceChildren(...r.unknown.map((d) => chip(`${d}?`, true, () => { r.unknown = r.unknown.filter((x) => x !== d); changed(); })), ...shown.map((d) => chip(districtName(d), false, () => { e.districts = e.districts.filter((x) => x !== d); changed(); })),
          ...(shown.length < e.districts.length ? [el("button", { type: "button", class: "link", onclick: () => { all = true; drawPlaces(); } }, `and ${e.districts.length - shown.length} more`)] : []), add);
      };
      const tick = el("input", { type: "checkbox", checked: r.on, "aria-label": `Include ${e.name}`, onchange: () => { r.on = tick.checked; later(); } });
      const status = select(app.boot().statuses.map((s) => [s, capital(s)]), e.status, { "aria-label": `Status of ${e.name}`, onchange: set("status") });
      const row = el("div", { class: "plan-row" }, tick, tile, el("div", { class: "what" }, name, el("div", {}, category, status)), el("div", { class: "days" }, first, last), places, say);
      row.addEventListener("focusout", () => setTimeout(() => { if (!row.contains(document.activeElement)) regroup(); }));
      const use = ({ start, end }) => { Object.assign(e, { start, end }); first.value = start; last.value = end; check(); name.focus({ preventScroll: true }); };
      const paint = () => {
        tile.replaceChildren(typeTile(e.category));
        row.classList.toggle("off", !r.on);
        const lacks = (re) => r.on && r.errors.some((x) => re.test(x));
        name.classList.toggle("need", lacks(/^Name/)); category.classList.toggle("need", lacks(/^Category/)); first.classList.toggle("need", lacks(/^Start date/)); last.classList.toggle("need", lacks(/^End date/)); add.classList.toggle("need", lacks(/district/i));
        const worked = r.worked.filter((w) => WORKED[w]), moved = r.was && (r.was.start !== e.start || r.was.end !== e.end);
        say.replaceChildren(...(r.on ? [
          r.errors.map((x) => el("p", { class: "asks" }, x, ".")),
          overlapLines(r),
          r.suggestion && mine.calendar && el("p", {}, `You can publish it anyway, or move it in your calendar to ${range(r.suggestion.start, r.suggestion.end)}.`),
          r.suggestion && !mine.calendar && el("p", {}, "You can publish it anyway, or ", el("button", { type: "button", class: "link", onclick: () => use(r.suggestion) }, `use ${range(r.suggestion.start, r.suggestion.end)}`), " instead."),
          r.organiser && r.organiser.toLowerCase() !== app.boot().org?.name.toLowerCase() && el("p", { class: "muted" }, `The plan says ${r.organiser} runs this. Untick it if it is not yours.`),
          worked.length > 0 && notice("warn", `Please check the ${new Intl.ListFormat("en").format(worked.map((w) => WORKED[w]))}: worked out from the ${mine.calendar ? "event" : "plan"}.`),
          r.action === "update" && el("p", {}, moved ? `Updates your campaign. It was ${range(r.was.start, r.was.end)}. ` : "Updates your campaign. ", !e.reference && el("button", { type: "button", class: "link", onclick: () => { r.asNew = true; check(); } }, "It is a new one instead")),
          r.asNew && el("p", {}, "Will be added as a new campaign. ", el("button", { type: "button", class: "link", onclick: () => { r.asNew = false; check(); } }, "Undo")),
          r.action === "same" && el("p", { class: "muted" }, "Already in the calendar. Publishing says it is still correct."),
        ] : [r.over && el("p", { class: "muted" }, `Already over${e.end ? `, on ${date(e.end)}` : ""}.`)]).flat(2).filter(Boolean), ...(r.quote ? [el("p", { class: "quote" }, `“${r.quote}”`)] : []));
      };
      drawPlaces();
      return [r, { row, paint }];
    }));
    let order = "";
    /** Rows move to their group once nobody is typing in them. */
    const regroup = () => {
      const now = mine.rows.map(groupOf).join();
      if (now === order || [...rowOf.values()].some(({ row }) => row.contains(document.activeElement) && document.activeElement.type !== "checkbox")) return;
      const active = document.activeElement;
      order = now;
      groups.replaceChildren(...grouped(mine.rows, (r) => rowOf.get(r).row).filter(Boolean));
      if (active?.isConnected && active !== document.body) active.focus({ preventScroll: true });
    };
    const paintAll = () => {
      rowOf.forEach(({ paint }) => paint());
      const n = ready().length, ask = mine.rows.filter((r) => groupOf(r) === "needs").length;
      publish.textContent = n ? `Publish ${plural(n, "campaign")}${mine.calendar ? " and read it daily" : ""}` : "Nothing to publish yet";
      publish.disabled = !n;
      note.textContent = [ask > 0 && mine.calendar ? `${ask} still ${ask === 1 ? "needs" : "need"} your answer. Without one, ${ask === 1 ? "it is" : "they are"} not published.` : ask > 0 && `${ask} ${n ? "more " : ""}${ask === 1 ? "needs" : "need"} your answer.${n ? ` We keep ${ask === 1 ? "it" : "them"} here for later.` : ""}`, !app.boot().org && n > 0 && "You sign in or join when you publish."].filter(Boolean).join(" ");
      news.textContent = `${publish.textContent}. ${note.textContent}`;
      regroup();
    };
    /** Links the calendar. An event that still lacks an answer is not sent, so it is asked again later. */
    const link = async (chosen) => {
      const rows = mine.rows.filter((r) => !r.on || chosen.includes(r)).map((r) => ({ reference: r.entry.reference, category: r.entry.category, districts: r.entry.districts, status: r.entry.status, asNew: r.asNew, skip: !r.on }));
      await linkNow("calendar", { url: mine.calendar, rows }, chosen, error, publish, () => { plan = null; keep(); });
    };
    const save = async () => {
      publish.disabled = true;
      const chosen = ready();
      if (mine.calendar) return link(chosen);
      try {
        const r = await api("POST", "/api/import", { rows: send().filter((_, i) => chosen.includes(mine.rows[i])), save: true });
        const left = mine.rows.filter((x) => x.on && !chosen.includes(x)), before = new Map(app.campaigns().map((c) => [c.id, c.updated]));
        plan = left.length ? { ...mine, rows: left, more: false } : null;
        keep();
        await refresh();
        done = { ...r, left: left.length, more: mine.more, changed: new Set(app.campaigns().filter((c) => before.get(c.id) !== c.updated).map((c) => c.id)), first: chosen.map((x) => x.entry.start).sort().find((d) => d >= app.boot().today) || chosen[0].entry.start };
        step = "done"; render(); show("done");
      } catch (e) { error.textContent = e.message; publish.disabled = false; }
    };
    // After signing in, some rows may turn out to be campaigns the organisation already has, so they are shown once more
    publish.addEventListener("click", () => (app.boot().org ? save() : signIn(() => { app.closeDialog(); draw(); })));
    paintAll(); check();
    return [
      mine.calendar ? el("p", {}, el("strong", {}, `${plural(mine.rows.length, "coming event")} found in your calendar. `), "Choose the type and the districts here. Change names and dates in your calendar, and we follow within a day.")
        : el("p", {}, el("strong", {}, `${plural(mine.rows.length, "campaign")} found in ${mine.name}. `), "Click any name, category, date or district to change it."),
      mine.more && notice("warn", mine.calendar ? "Your calendar has more events than can be shown at once. A calendar with only campaigns works best." : "The plan has more campaigns than can be read at once. Publish these, then send the rest."),
      el("datalist", { id: "plan-categories" }, app.boot().categories.map((x) => el("option", { value: x }))), groups,
      el("div", { class: "publish" }, error, publish, el("button", { type: "button", onclick: again }, "Start again"), note), news,
    ];
  };

  /* ---------- 2, for a sheet: it is changed there, so here it is only shown ---------- */
  const linkNow = async (kind, body, good, error, publish, then) => {
    publish.disabled = true;
    try {
      const before = new Map(app.campaigns().map((c) => [c.id, c.updated]));
      await api("POST", "/api/sheet", { action: "link", ...body });
      await refresh();
      done = { sheet: app.boot().org.sheet?.note || "Published.", kind, changed: new Set(app.campaigns().filter((c) => before.get(c.id) !== c.updated).map((c) => c.id)), first: good.map((r) => r.entry.start).sort().find((d) => d >= app.boot().today) || good[0].entry.start };
      then(); sheet = null; step = "done"; render(); show("done");
    } catch (e) { error.textContent = e.message; publish.disabled = false; }
  };
  const sheetStep = () => {
    const rows = sheet.rows.map((r) => ({ ...r, on: !r.over })), good = rows.filter((r) => r.on && !r.errors.length), ask = rows.filter((r) => groupOf(r) === "needs").length, error = el("p", { class: "error", role: "alert" });
    const publish = el("button", { class: "primary", type: "button", disabled: !good.length, onclick: () => linkNow("sheet", { url: sheet.url }, good, error, publish, () => {}) }, good.length ? `Publish ${plural(good.length, "campaign")} and read it daily` : "Nothing to publish yet");
    return [
      el("p", {}, el("strong", {}, `${plural(rows.length, "campaign")} found in your sheet. `), "To change one, change it in the sheet and look again."),
      grouped(rows, (r) => { const e = r.entry; return el("div", { class: `plan-row plain${r.on ? "" : " off"}` }, typeTile(e.category), el("div", { class: "what" }, el("strong", {}, e.name || "No name"), el("div", { class: "muted" }, [e.category, e.start && e.end && range(e.start, e.end), e.districts.map(districtName).join(", ")].filter(Boolean).join(" · "))), el("div", { class: "say" }, r.on ? [r.errors.map((x) => el("p", { class: "asks" }, `Row ${r.line}: ${x}.`)), overlapLines(r)] : el("p", { class: "muted" }, "Already over."))); }),
      el("div", { class: "publish" }, error, publish, el("button", { type: "button", onclick: async (e) => { e.target.disabled = true; try { sheet.rows = (await api("POST", "/api/sheet", { url: sheet.url })).rows; draw(); } catch (x) { error.textContent = x.message; e.target.disabled = false; } } }, "Look again"), el("button", { type: "button", onclick: () => show("add") }, "Use another link"),
        ask > 0 && el("span", { class: "muted" }, `${plural(ask, "row")} left out until ${ask === 1 ? "it is" : "they are"} corrected in the sheet.`)),
    ];
  };

  /* ---------- 3: published ---------- */
  const doneStep = () => {
    const n = (done.created ?? 0) + (done.updated ?? 0) + (done.unchanged ?? 0), parts = [done.created && `${done.created} added`, done.updated && `${done.updated} updated`, done.unchanged && `${done.unchanged} unchanged`].filter(Boolean);
    const see = el("button", { type: "button", class: "primary", onclick: () => { const { changed, first } = done; if (!plan) { step = "add"; done = null; } showLanded((c) => changed.has(c.id)); go({ tab: "calendar", view: "month", month: first.slice(0, 7) }); showNew(); } }, "See them in the calendar");
    const box = empty("check", done.sheet ? `Your ${done.kind} is linked` : `${plural(n, "campaign")} ${n === 1 ? "is" : "are"} in the calendar`, done.sheet ? `${done.sheet} We read it again every day.` : `${parts.join(", ")}. Everyone can see your plan now.`,
      see, done.left ? el("button", { type: "button", onclick: () => show("check") }, `Answer the other ${done.left}`) : el("button", { type: "button", onclick: again }, "Import another plan"));
    box.classList.add("published");
    if (done.more) box.append(el("p", { class: "muted" }, "The plan had more campaigns than could be read at once. Send the rest now."));
    return box;
  };

  const STEPS = { add: addStep, columns: columnsStep, check: checkStep, sheet: sheetStep, done: doneStep };
  let typed = false; // a link in a box that was not sent yet
  root.addEventListener("input", (e) => { if (e.target.name === "url") typed = Boolean(e.target.value); });
  const draw = (...args) => {
    typed = false;
    if ((step === "check" && !plan) || (step === "columns" && !file) || (step === "sheet" && !sheet?.rows) || (step === "done" && !done)) step = plan ? "check" : "add";
    root.replaceChildren(...[head(), STEPS[step](...args)].flat(3).filter(Boolean));
  };
  let drawnFor;
  return {
    /** The same page again when the calendar refreshes itself, so nothing typed is lost. Drawn anew only when who is signed in changed. */
    page: () => { const who = app.boot().org?.id ?? ""; if (drawnFor !== who || (step === "add" && !typed && !root.contains(document.activeElement) && !root.querySelector(".reading"))) { drawnFor = who; draw(); } return [root]; },
    /** The Import button: a finished import makes room for the next one. */
    /** From the organisation's own window: straight to the events that wait for an answer. */
    openLink,
    open: () => { if (step === "done") { done = null; step = plan ? "check" : "add"; draw(); } },
    /** Signing out on a shared computer leaves no plan behind. */
    forget: () => { othersOpen = false; plan = null; file = null; sheet = null; done = null; step = "add"; keep(); drawnFor = undefined; },
  };
};
