// The address bar is the router: "#/", "#/flags/12", "#/rules"... A link to a flag can be shared, and the browser's back button
// goes from a flag to the list on a phone. "#/" is the home page: the flags for a supervisor, the overview for the manager.
import type { Role } from "./api/types";

export type Page = "home" | "campaigns" | "today" | "flags" | "team" | "rules" | "feedback" | "metrics" | "alerts";
export interface Route {
  page: Page;
  flag: number | null;
  campaign?: string;
  team?: string;
  problem?: string;
}
const PAGES: Page[] = ["home", "campaigns", "today", "flags", "team", "rules", "feedback", "metrics", "alerts"];

export const NAV: Record<Role, { page: Page; label: string }[]> = {
  supervisor: [
    { page: "flags", label: "Flags" },
    { page: "team", label: "My team" },
    { page: "campaigns", label: "Common problems" },
    { page: "alerts", label: "Alerts sent" },
    { page: "rules", label: "Rules" },
  ],
  manager: [
    { page: "campaigns", label: "Campaigns" },
    { page: "today", label: "Today" },
    { page: "flags", label: "All flags" },
    { page: "team", label: "Teams" },
    { page: "rules", label: "Rules" },
    { page: "feedback", label: "What we learned" },
    { page: "metrics", label: "Results" },
    { page: "alerts", label: "Alerts sent" },
  ],
};

export function parse(hash: string): Route {
  const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  if (parts[0] === "flags" && /^\d{1,9}$/.test(parts[1] ?? "")) return { page: "flags", flag: Number(parts[1]) };
  const old = /^flag-(\d{1,9})$/.exec(parts[0] ?? ""); // the link in alerts sent before the addresses changed
  if (old && parts.length === 1) return { page: "flags", flag: Number(old[1]) };
  const id = /^[\w-]{1,64}$/;
  if (parts[0] === "campaigns" && id.test(parts[1] ?? "") && parts[2] === "problem" && id.test(parts[3] ?? ""))
    return { page: "campaigns", flag: null, campaign: parts[1], problem: parts[3] };
  if (parts[0] === "campaigns" && id.test(parts[1] ?? ""))
    return {
      page: "campaigns",
      flag: null,
      campaign: parts[1],
      ...(id.test(parts[2] ?? "") ? { team: parts[2] } : {}),
    };
  return { page: PAGES.find((p) => p === parts[0]) ?? "home", flag: null };
}

export function hrefFor(route: Route): string {
  if (route.flag !== null) return `#/flags/${route.flag}`;
  if (route.campaign && route.problem) return `#/campaigns/${route.campaign}/problem/${route.problem}`;
  if (route.campaign) return `#/campaigns/${route.campaign}${route.team ? `/${route.team}` : ""}`;
  return route.page === "home" ? "#/" : `#/${route.page}`;
}

/** The page a role sees for a route: a supervisor starts with their flags, the manager with the campaigns. */
export const pageFor = (role: Role, page: Page): Page =>
  role === "supervisor" ? (page === "home" || page === "today" ? "flags" : page) : page === "home" ? "campaigns" : page;

export const readHash = () => parse(window.location.hash);
export function go(route: Route) {
  window.location.hash = hrefFor(route);
}
