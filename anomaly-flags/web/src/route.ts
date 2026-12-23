// The address bar is the router: "#/", "#/flags/12", "#/rules"... A link to a flag can be shared, and the browser's back button
// goes from a flag to the list on a phone. "#/" is the home page: the flags for a supervisor, the overview for the manager.
import type { Role } from "./api/types";

export type Page = "home" | "flags" | "team" | "rules" | "feedback" | "metrics" | "alerts";
export interface Route {
  page: Page;
  flag: number | null;
}
const PAGES: Page[] = ["home", "flags", "team", "rules", "feedback", "metrics", "alerts"];

export const NAV: Record<Role, { page: Page; label: string }[]> = {
  supervisor: [
    { page: "flags", label: "Flags" },
    { page: "team", label: "My team" },
    { page: "alerts", label: "Alerts sent" },
    { page: "rules", label: "Rules" },
  ],
  manager: [
    { page: "home", label: "Overview" },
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
  return { page: PAGES.find((p) => p === parts[0]) ?? "home", flag: null };
}

export function hrefFor(route: Route): string {
  if (route.flag !== null) return `#/flags/${route.flag}`;
  return route.page === "home" ? "#/" : `#/${route.page}`;
}

/** The page a role sees for a route: a supervisor's home is the flag list. */
export const pageFor = (role: Role, page: Page): Page => (page === "home" && role === "supervisor" ? "flags" : page);

export const readHash = () => parse(window.location.hash);
export function go(route: Route) {
  window.location.hash = hrefFor(route);
}
