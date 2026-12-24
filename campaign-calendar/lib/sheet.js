import https from "node:https";
import { lookup } from "node:dns";
import { BlockList, isIP } from "node:net";

/** The link could not be read. The message is for the person who gave it. */
export class SheetProblem extends Error {}
const MAX_BYTES = 4 * 1024 * 1024, TIMEOUT_MS = 15000, MAX_HOPS = 5;

// Addresses inside a private network. A link must never make this server read those
const inside = new BlockList();
[["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4]].forEach(([a, n]) => inside.addSubnet(a, n, "ipv4"));
/** Only ordinary public addresses pass. In IPv6 those start with 2 or 3, and some of them carry an IPv4 address inside. */
export const isPublic = (address) => {
  const kind = isIP(address);
  if (kind === 4) return !inside.check(address, "ipv4");
  return kind === 6 && /^[23]/.test(address) && !/^(2002|2001:0{0,4}):/i.test(address);
};
/** Checked when connecting, so a name cannot answer with one address now and another a moment later. */
const publicOnly = (host, options, done) => lookup(host, { ...options, all: true }, (error, list) => {
  if (error) return done(error);
  if (!list.length || list.some((a) => !isPublic(a.address))) return done(new SheetProblem("This link does not lead to a public address."));
  return options.all ? done(null, list) : done(null, list[0].address, list[0].family);
});

/** A Google Calendar page names its calendar in the address. The same calendar as a file has another address. */
const calendarFile = (u) => {
  if (u.hostname !== "calendar.google.com" || u.pathname.includes("/ical/")) return u;
  const cid = u.searchParams.get("cid"), id = u.searchParams.get("src") || (cid && (cid.includes("@") ? cid : Buffer.from(cid, "base64url").toString("utf8")));
  return id && /^[\w.%+-]+@[\w.-]+$/.test(id) ? new URL(`https://calendar.google.com/calendar/ical/${encodeURIComponent(id)}/public/basic.ics`) : u;
};
/** The address to download. A Google Sheet has one for each tab. Returns null for a link that is not usable. */
export const sheetUrl = (link) => {
  let u;
  try { u = calendarFile(new URL(String(link).trim().replace(/^webcals?:/i, "https:"))); } catch { return null; }
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443") || u.href.length > 1000 || (isIP(host) && !isPublic(host))) return null;
  const id = u.hostname === "docs.google.com" && /^\/spreadsheets\/d\/([\w-]{20,})/.exec(u.pathname)?.[1];
  if (!id || id === "e") return u.href;
  const tab = /[#&?]gid=(\d+)/.exec(u.href)?.[1];
  return `https://docs.google.com/spreadsheets/d/${id}/export?format=csv${tab ? `&gid=${tab}` : ""}`;
};

/** What to say when a link cannot be read, in words that fit a sheet or a calendar. */
const WORDS = {
  sheet: { closed: "The sheet could not be opened. Set it so that anyone with the link can view it.", page: "The link opens a web page, not a sheet. Set the sheet so that anyone with the link can view it." },
  calendar: { closed: "The calendar could not be opened. Make it public, or use its secret address that ends in .ics.", page: "The link opens a web page, not the calendar itself. Copy the address that ends in .ics from the calendar's settings." },
};
export const looksLikeCalendar = (link) => /^webcals?:|\.ics(\W|$)|\/ical\/|^https:\/\/(calendar\.google|outlook)\./i.test(String(link).trim());

const get = (url, what) => new Promise((resolve, reject) => {
  const req = https.get(url, { lookup: publicOnly, signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: "text/csv, text/calendar, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, */*" } }, (res) => {
    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) { res.resume(); return resolve({ next: res.headers.location }); }
    if (res.statusCode !== 200) { res.resume(); return reject(new SheetProblem(WORDS[what].closed)); }
    const chunks = [];
    let size = 0;
    res.on("data", (chunk) => { size += chunk.length; if (size > MAX_BYTES) { req.destroy(); reject(new SheetProblem(`The ${what} is larger than 4 MB.`)); } else chunks.push(chunk); });
    res.on("end", () => resolve({ body: Buffer.concat(chunks), type: res.headers["content-type"] || "" }));
    res.on("error", reject);
  });
  req.on("error", reject);
});

/** Reads the file behind a link. Every step of a redirect is checked like the first. */
export const fetchSheet = async (link) => {
  let url = sheetUrl(link);
  const what = looksLikeCalendar(link) ? "calendar" : "sheet";
  try {
    for (let hop = 0; url && hop < MAX_HOPS; hop++) {
      const r = await get(url, what);
      if (!r.next) {
        // A private sheet answers with a page to sign in
        if (/text\/html/i.test(r.type)) throw new SheetProblem(WORDS[what].page);
        return r.body;
      }
      url = sheetUrl(new URL(r.next, url).href);
    }
  } catch (e) { throw e instanceof SheetProblem ? e : new SheetProblem(`The ${what} could not be reached. Check the link and try again.`); }
  throw new SheetProblem("Use a full link that starts with https://");
};
