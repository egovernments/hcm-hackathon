// The address bar is the state of navigation: #/, #/new, #/p/<plan id>/<step>.

export type Step = "files" | "columns" | "places" | "plan" | "output";
export type Route = { page: "home" } | { page: "new" } | { page: "plan"; id: string; step: Step | null };

export const STEPS: { step: Step | "setup"; name: string }[] = [
  { step: "setup", name: "Set up" },
  { step: "files", name: "Your files" },
  { step: "columns", name: "Columns" },
  { step: "places", name: "Places" },
  { step: "plan", name: "Plan & improve" },
  { step: "output", name: "Output" },
];

export function readHash(): Route {
  const parts = window.location.hash.replace(/^#\/?/, "").split("/");
  if (parts[0] === "new") return { page: "new" };
  if (parts[0] === "p" && parts[1]) {
    const step = STEPS.some((s) => s.step === parts[2]) ? (parts[2] as Step) : null;
    return { page: "plan", id: parts[1], step };
  }
  return { page: "home" };
}

export function go(route: Route) {
  window.location.hash =
    route.page === "home" ? "/" : route.page === "new" ? "/new" : `/p/${route.id}${route.step ? `/${route.step}` : ""}`;
}
