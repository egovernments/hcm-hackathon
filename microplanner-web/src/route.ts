// The address bar is the state of navigation:
//   #/                       your microplans
//   #/new                    a new one
//   #/p/<plan id>/<step>     a step of one plan; the plan step also takes ?area=<health area id>
//   #/overview               every district next to the outside sources
//   #/overview/<plan id>     one district, by health area

export type Step = "files" | "columns" | "places" | "plan" | "output";
export type Route =
  | { page: "home" }
  | { page: "new" }
  | { page: "plan"; id: string; step: Step | null; area?: string }
  | { page: "overview"; id: string | null };

export const STEPS: { step: Step | "setup"; name: string }[] = [
  { step: "setup", name: "Set up" },
  { step: "files", name: "Your files" },
  { step: "columns", name: "Columns" },
  { step: "places", name: "Places" },
  { step: "plan", name: "Plan & improve" },
  { step: "output", name: "Output" },
];

export function readHash(hash: string = window.location.hash): Route {
  const [path = "", query = ""] = hash.replace(/^#\/?/, "").split("?");
  const parts = path.split("/");
  if (parts[0] === "new") return { page: "new" };
  if (parts[0] === "overview") return { page: "overview", id: parts[1] || null };
  if (parts[0] === "p" && parts[1]) {
    const step = STEPS.some((s) => s.step === parts[2]) ? (parts[2] as Step) : null;
    const area = new URLSearchParams(query).get("area") ?? undefined;
    return { page: "plan", id: parts[1], step, ...(area ? { area } : {}) };
  }
  return { page: "home" };
}

export function hashOf(route: Route): string {
  switch (route.page) {
    case "home":
      return "/";
    case "new":
      return "/new";
    case "overview":
      return route.id ? `/overview/${route.id}` : "/overview";
    case "plan": {
      const step = route.step ? `/${route.step}` : "";
      const area = route.area ? `?${new URLSearchParams({ area: route.area })}` : "";
      return `/p/${route.id}${step}${area}`;
    }
  }
}

export function go(route: Route) {
  window.location.hash = hashOf(route);
}
