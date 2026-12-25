/* What the sentence checker (claims.ts) reads and what it finds. */
export type Figure = {
  part: string; partTitle: string; measure: string; label: string; value: number; percent: boolean; shown: string;
  /** The row it stands on ("Yarori"), empty for a figure about the whole report. */ place: string;
  /** Set when it covers only part of the campaign ("cycle 2", "the latest day"). */ period?: string;
  /** A share of a target, so 100% means the target was reached. */ ofTarget?: boolean;
  headline?: boolean;
  /** What sort of place it is, as people say it ("District", "Ward", "Health facility"), so "3 of 9 districts" can be counted. Set it only when every place of that sort is here, never for a "top 12". */ kind?: string;
  /** The place it lies in ("Kelodor" for a ward there), so a sentence may name both. */ within?: string;
};
export type Trend = { part: string; partTitle: string; measure: string; label: string; from: Figure; to: Figure; lowIsGood?: boolean };
export type Spread = { measure: string; lowIsGood?: boolean; part: string; label: string; by: string; low: Figure; high: Figure; adds: boolean };
export type Facts = { /** Names of the area the whole report is about. */ area?: string[]; figures: Figure[]; trends: Trend[]; spreads: Spread[]; /** Status limits a writer may quote, as shares. */ lines: number[]; /** A part shows reasons, so words about causes can be checked by a reader. */ reasons?: boolean; /** The issues log, when the report has one. */ issues?: { open: number; done: number } };
export type Fix = { start: number; end: number; text: string };
export type Issue = { kind: "number" | "place" | "measure" | "target" | "direction" | "period" | "rank" | "band" | "cutoff" | "compare" | "name" | "unknown" | "cause" | "missing"; start: number; end: number; said: string; why: string; fix?: Fix };
export type Match = { start: number; end: number; figure: Figure };
