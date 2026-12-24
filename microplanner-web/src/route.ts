// The address bar is the state of navigation:
//   #/                       your microplans
//   #/new                    a new one
//   #/p/<plan id>/<step>     a step of one plan; the plan step also takes ?area=<health area id>
//   #/overview               every district next to the outside sources
//   #/overview/<plan id>     one district, by health area
//   #/master-data            the organisation's standard figures, to read
//   #/p/<plan id>/try        "Try it out" with other figures; ?from=<step> is where Apply goes back to

export type Step = "files" | "columns" | "places" | "plan" | "review" | "finish";
export type Route =
  | { page: "home" }
  | { page: "new" }
  | { page: "plan"; id: string; step: Step | null; area?: string }
  | { page: "overview"; id: string | null }
  | { page: "masterData" }
  | { page: "try"; id: string; from: Step | null };

/** Every page of a plan, in order. The header shows them as four stages. */
export const STEPS: { step: Step | "setup"; name: string }[] = [
  { step: "setup", name: "Set up" },
  { step: "files", name: "Files" },
  { step: "columns", name: "Columns" },
  { step: "places", name: "Places" },
  { step: "plan", name: "Plan" },
  { step: "review", name: "Review" },
  { step: "finish", name: "Finish" },
];

export interface Stage {
  name: string;
  steps: (Step | "setup")[];
}

/** What the user sees as the way through: getting the files right is one stage, whatever pages it takes. */
export const STAGES: Stage[] = [
  { name: "Files", steps: ["setup", "files", "columns", "places"] },
  { name: "Plan", steps: ["plan"] },
  { name: "Review", steps: ["review"] },
  { name: "Finish", steps: ["finish"] },
];

export function stepName(step: Step): string {
  return STEPS.find((s) => s.step === step)?.name ?? step;
}

/** Steps that had another name: old links and bookmarks still open the right page. */
const RENAMED: Record<string, Step> = {
  suggestions: "review",
  decisions: "review",
  check: "finish",
  final: "finish",
  output: "finish",
};

function stepOf(name: string | null | undefined): Step | null {
  const step = RENAMED[name ?? ""] ?? name;
  return STEPS.some((s) => s.step === step && s.step !== "setup") ? (step as Step) : null;
}

export function readHash(hash: string = window.location.hash): Route {
  const [path = "", query = ""] = hash.replace(/^#\/?/, "").split("?");
  const parts = path.split("/");
  if (parts[0] === "new") return { page: "new" };
  if (parts[0] === "overview") return { page: "overview", id: parts[1] || null };
  if (parts[0] === "master-data") return { page: "masterData" };
  if (parts[0] === "p" && parts[1]) {
    if (parts[2] === "try") return { page: "try", id: parts[1], from: stepOf(new URLSearchParams(query).get("from")) };
    const step = stepOf(parts[2]);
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
    case "masterData":
      return "/master-data";
    case "try":
      return `/p/${route.id}/try${route.from ? `?${new URLSearchParams({ from: route.from })}` : ""}`;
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
