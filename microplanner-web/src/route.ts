// The address bar is the state of navigation:
//   #/                       your microplans
//   #/new                    a new one
//   #/p/<plan id>/<step>     a step of one plan; plan and answers also take ?area=<health area id>
//   #/fill/<token>           the form behind a link, for somebody in the field
//   #/overview               every district next to the outside sources
//   #/overview/<plan id>     one district, by health area
//   #/master-data            the organisation's standard figures, to read
//   #/p/<plan id>/try        "Try it out" with other figures; ?from=<step> is where Apply goes back to

import type { DataSource } from "./api/types";

type FromFiles = "files" | "columns" | "places";
type FromTheField = "form" | "answers";
export type Step = FromFiles | FromTheField | "plan" | "decisions" | "suggestions" | "check" | "final";
export type Route =
  | { page: "home" }
  | { page: "new" }
  | { page: "fill"; token: string }
  | { page: "plan"; id: string; step: Step | null; area?: string }
  | { page: "overview"; id: string | null }
  | { page: "masterData" }
  | { page: "try"; id: string; from: Step | null };

interface NamedStep {
  step: Step | "setup";
  name: string;
}

/** The steps after "Set up": where the numbers come from. The rest is the same for every plan. */
const SOURCE_STEPS: Record<DataSource, NamedStep[]> = {
  files: [
    { step: "files", name: "Files" },
    { step: "columns", name: "Columns" },
    { step: "places", name: "Places" },
  ],
  collect: [
    { step: "form", name: "Form" },
    { step: "answers", name: "Answers" },
  ],
};
const SHARED_STEPS: NamedStep[] = [
  { step: "plan", name: "First plan" },
  { step: "suggestions", name: "Suggestions" },
  { step: "decisions", name: "Decisions" },
  { step: "check", name: "Final check" },
  { step: "final", name: "Final plan" },
];

export function stepsOf(source: DataSource): NamedStep[] {
  return [{ step: "setup", name: "Set up" }, ...SOURCE_STEPS[source], ...SHARED_STEPS];
}

/** A step this plan has. A plan from the field has no files to put right, but answers; and the other way round. */
export function stepFor(step: Step, source: DataSource): Step {
  if (stepsOf(source).some((s) => s.step === step)) return step;
  return source === "collect" ? "answers" : "files";
}

export function stepName(step: Step, source: DataSource): string {
  const shown = stepFor(step, source);
  return stepsOf(source).find((s) => s.step === shown)?.name ?? shown;
}

const ALL_STEPS = [...stepsOf("files"), ...stepsOf("collect")];

/** Steps that had another name: old links and bookmarks still open the right page. */
const RENAMED: Record<string, Step> = { output: "final", people: "answers" };

function stepOf(name: string | null | undefined): Step | null {
  const step = RENAMED[name ?? ""] ?? name;
  return ALL_STEPS.some((s) => s.step === step && s.step !== "setup") ? (step as Step) : null;
}

export function readHash(hash: string = window.location.hash): Route {
  const [path = "", query = ""] = hash.replace(/^#\/?/, "").split("?");
  const parts = path.split("/");
  if (parts[0] === "new") return { page: "new" };
  if (parts[0] === "fill") return { page: "fill", token: parts[1] ?? "" };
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
    case "fill":
      return `/fill/${route.token}`;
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
