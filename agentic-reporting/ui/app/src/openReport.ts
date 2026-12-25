/* What is open right now, for parts of the app that aren't the editor (chat, Superset). Read `.value` in a component and it
   follows along. The editor fills in `openReport` while a report is open; elsewhere it is null. */
import { signal } from "@preact/signals";
import type { Plan } from "./report/state.ts";
import type { Section, Spec } from "./types";

/** What the chat filled in beside the parts. "me" and groups only; people chosen by name stay as they are. */
export type Filled = Partial<Pick<Plan, "when" | "last" | "to" | "formats">>;

export type OpenReport = {
  /** The report as the person wrote it, and as their role may see it. Take figures only from `view`. */
  spec: Spec; view: Spec;
  /** Set once it is saved in the sharing service. */ savedId: string | null;
  /** The part they have selected. */ selected: string | null; select: (id: string | null) => void;
  /** Any change to the report. One call is one step for Undo, so make one call for one accepted proposal. */
  change: (fn: (spec: Spec) => Spec) => void;
  /** Puts new parts in: after the part with this id, or at the end. They get fresh ids. One step for Undo. Returns the new ids. */
  add: (sections: Omit<Section, "id">[], after?: string | null) => string[];
  /** A suggestion of the assistant as this report would have it: dates belong to the report, not to each part. For showing and for accepting. */
  take: (next: Spec, changes: { op: string }[]) => Spec;
  undo: () => void;
  /** Only where who gets it, when and as what are set too. `offers`: what the chat may know of that and choose from (forChat in setup/fill.ts).
      `fill`: the report and these settings together, one step for Undo. `checking`: the step where the figures are looked at. */
  setup?: { offers: () => unknown; fill: (spec: Spec, filled?: Filled) => void; checking: boolean };
};
export const openReport = signal<OpenReport | null>(null);
/** Which place is showing, and the kind of record open in Data. */
export const openPlace = signal<{ at: "home" | "ask" | "reports" | "dashboards" | "data" | "edit" | "templates" | "schedules" | "inbox" | "campaigns" | "integrations"; thing: string; campaign: string }>({ at: "home", thing: "", campaign: "" });
