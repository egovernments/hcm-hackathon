export type Filter = { dimension: string; op: string; value: string | number | boolean | (string | number | boolean)[]; /** The reader may not know the value, so there is none (closed.mjs). */ closed?: true };
export type TimeRange = { last: string } | { from: string; to: string } | { period: string; offset?: number; count?: number };
export type Query = {
  kind?: "breakdown" | "series" | "value" | "rows" | "points";
  measure?: string; measures?: string[]; dimension?: string; by?: string; grain?: string; limit?: number;
  sort?: "asc" | "desc"; sortBy?: string; compare?: "previous_period"; share?: boolean; other?: boolean; compute?: unknown;
  entity?: string; columns?: string[]; orderBy?: { key: string; dir: "asc" | "desc" }; color?: string; size?: string; label?: string;
  time?: TimeRange; filters?: Filter[];
};
export type Show = "kpi" | "bar" | "line" | "table" | "map" | "text";
export type Block = "issues" | "conclusion" | "note";
/** The days a report is about, both included, or a range that moves with the data: "the last 3 days". */
export type Dates = { from: string; to: string } | { last: number };
/** What a figure does with a range: app/catalogue/ranges.mjs. */
export type OverRange = "dates" | "to-end" | "end-day" | "cycle" | "none";
export type Period = { campaign: string; campaignType: string; cycle: string; from: string; to: string; main: { from: string; to: string }; mopUp?: { from: string; to: string }; early?: { from: string; to: string } };
/** How single days were kept before there were ranges. */
export type ReplayAt = { cycle: string; campaign_day: string };
/** A part that brought its own figures, because our data service can't answer it. */
export type SuppliedData = { columns: { key: string; label?: string; kind: "dimension" | "time" | "measure"; format?: string; grain?: string }[]; rows: (string | number | boolean | null)[][]; asOf?: string; cut?: boolean; from?: string };
export type Section = {
  /** Sentences the catalogue writes for this part, with {names} to fill in. */ sentence?: Record<string, any>; sentenceIfNone?: string; rowSentence?: string; rowSentenceIfNone?: string; rowSentenceIfAll?: string; small?: unknown; first?: unknown; /** The report with the details behind this part. */ opens?: { report: string; filter?: string; range?: boolean }; /** Leave out rows where every figure is 0. */ dropZeros?: boolean;
  overRange?: OverRange; /** The number that rule was written for. */ ruleFor?: string; /** What the figure covers in the report's dates, in words. */ covers?: string; /** Its cycle limit came from the report's dates. */ dated?: boolean; /** A person gave this part dates of its own. */ ownDates?: boolean;
  /** Column names a report prescribes, by key. */ columnLabels?: Record<string, string>;
  data?: SuppliedData; source?: { system: string; ref?: Record<string, unknown>; url?: string };
  /** Which part of a replayed cycle this shows, and what to say when that is nothing. */ replay?: "day" | "to date" | "cycle"; emptyText?: string;
  id: string; title: string; note?: string; show: Show; query: Query; text?: string;
  /* Extras of this app; other services may ignore them */
  /** On a map: what this part was limited to and positions can't be, and the part as it was before. Leaving the map brings the limits back. */ off?: { filters: Filter[]; time?: Query["time"]; was: Pick<Section, "title" | "show" | "query"> & { auto?: boolean } };
  block?: Block; internalOnly?: boolean; from?: string; needs?: string; availability?: string; status?: boolean; mapMeasure?: string; types?: string[]; report?: string; hidden?: string; /** The question makes no sense for this data; it is not about the role. */ misfit?: boolean;
};
export type Spec = {
  id: string; title: string; subtitle: string; campaign: string; audience: "internal" | "partner"; filters: Filter[];
  sections: Section[]; theme: string; createdBy: string; createdAt: string;
  orientation?: "portrait" | "landscape"; basedOn?: string; highLine?: number; missing?: { title: string; needs: string }[]; /** The day a daily report is shown for. */ at?: ReplayAt; /** The dates this report is about, both included. The same name as in sharing (services/share/ranges.mjs). */ range?: Dates; /** What another tool sent along with a draft; only that tool's folder reads it. */ draft?: Record<string, unknown>;
};
export type Col = { key: string; role: "dim" | "time" | "measure" | "previous" | "change" | "share" | "count" | "geo" | "other"; label: string; hidden?: boolean };
export type Data = { ok: true; /** A list of places with a problem that is rightly empty: what it says. */ none?: string; /** Maps: how wide each square is, in degrees, and how many positions were left out. */ cell?: number; hidden?: number; readAt: string; now: string; /** Places without records that a short "lowest" list leaves out. */ silent?: string[]; /** Places a list of falls or losses leaves out, because one cycle has only a few records. */ low?: string[]; /** Why a figure is empty: place, then measure. */ blank?: Record<string, Record<string, "records" | "target" | "few">>; columns: Col[]; rows: (string | number | null)[][] };
export type Refusal = { ok: false; code: string; error: string; nearest?: string; key?: string };
export type Result = Data | Refusal;
export type Measure = { key: string; label: string; entity: string; format: string; nature: string; hint?: string; plain?: string; formula?: string; good?: string; overRange?: OverRange; availability?: string; partnerSafe?: boolean; groupBy?: string[]; notConnected?: string[]; packLabel?: string };
export type Dimension = { key: string; label: string; entity: string; type: string; hint?: string; plain?: string; sensitive?: boolean; partnerSafe?: boolean };
export type Entity = { key: string; label: string; plain?: string; grain: string; group: string; hasTime: boolean; hasLocation: boolean; icon?: string; source?: string; fields: { key: string; label: string; plain?: string; sensitive?: boolean; safe?: boolean; type?: string; now: boolean }[] };
export type Link = { from: string; to: string; plain: string; type: string };
export type Thing = { key: string; label: string; plain?: string; group: string; icon?: string; source?: string };
export type Report = { key: string; title: string; for: string[]; when: string; answers: string; sections: Section[]; campaignTypes: string[]; origin?: string; availability?: string; mine?: boolean; rank?: number; decision?: string; why?: string; rangeDefault?: Record<string, { from: string; to: string }> };
export type Campaign = { name: string; type: string };
export type AsOf = { /** Null with lastDay: not known, and never today's date in its place. */ now: string | null; lastDay: string | null; from: string | null };
export type Pack = {
  measures: Map<string, Measure>; dimensions: Map<string, Dimension>; entities: Map<string, Entity>;
  periods: Period[]; reports: Report[]; waiting: Report[]; campaigns: Campaign[]; links: Link[]; later: Thing[]; highLine: number; asOf: AsOf; catalogue: boolean; description: string; /** What to call this data on every page: from the server's setting. */ dataLabel?: string;
};
export type Services = { formats: unknown | null; roles: unknown | null; checked: boolean };
