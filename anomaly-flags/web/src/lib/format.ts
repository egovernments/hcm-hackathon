// Showing values. One place, so every screen writes times, numbers and names the same way.
// The campaign clock is IST; the engine reports its time zone name in /api/state and the app calls setZone with it.

let zone = "Asia/Kolkata";
export function setZone(name: string | null | undefined) {
  if (!name) return;
  try {
    new Intl.DateTimeFormat("en-IN", { timeZone: name });
    zone = name;
  } catch {
    // unknown zone name: keep the current one
  }
}

const valid = (ts: unknown): ts is number => typeof ts === "number" && Number.isFinite(ts) && ts > 0;

export function clock(ts: unknown, withSeconds = false): string {
  if (!valid(ts)) return "--:--";
  return new Date(ts * 1000).toLocaleTimeString("en-IN", {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
    second: withSeconds ? "2-digit" : undefined,
    hour12: false,
  });
}

/** Wall-clock time of the viewer's own machine (for audit rows, which record real time too). */
export function wallClock(ts: unknown): string {
  if (!valid(ts)) return "--:--";
  return new Date(ts * 1000).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false });
}

export function humanize(key: string): string {
  const spaced = key.replace(/_/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
  return spaced ? spaced[0]!.toUpperCase() + spaced.slice(1) : "";
}

export function num(n: unknown, digits = 0): string {
  return typeof n === "number" && Number.isFinite(n)
    ? n.toLocaleString("en-IN", { maximumFractionDigits: digits })
    : "-";
}

export function pct(n: unknown, digits = 0): string {
  return typeof n === "number" && Number.isFinite(n) ? `${num(n, digits)}%` : "-";
}

export function minutes(n: unknown): string {
  if (typeof n !== "number" || !Number.isFinite(n)) return "-";
  if (n < 1) return "under a minute";
  if (n < 90) return `${num(n, n < 10 ? 1 : 0)} min`;
  return `${num(n / 60, 1)} h`;
}

export function seconds(n: unknown): string {
  if (typeof n !== "number" || !Number.isFinite(n)) return "-";
  return n < 90 ? `${num(n, 1)} s` : minutes(n / 60);
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${num(n)} ${n === 1 ? one : many}`;
}

/** "3 min ago" in replay time, from two epoch-second values. */
export function since(then: unknown, now: unknown): string {
  if (!valid(then) || !valid(now)) return "";
  const diff = Math.max(0, (now as number) - then);
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
  return `${num(diff / 3600, 1)} h ago`;
}

/** "5 h 4 min" from a number of minutes. */
export function duration(mins: unknown): string {
  if (typeof mins !== "number" || !Number.isFinite(mins)) return "-";
  const m = Math.max(0, Math.floor(mins));
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
}
