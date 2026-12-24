// Campaign -> team -> worker: which problems happen most, where, and what usually helps. HCM totals and the synthetic demo day
// are both shown, always labelled and never added together.
import { useState, type ReactNode } from "react";
import { api } from "../api/client";
import type {
  CampaignDetail,
  CampaignSummary,
  CampaignTeam,
  Count,
  Group,
  Problem,
  Spread,
  TeamWorker,
} from "../api/types";
import { Chip, Disclosure, Empty, ErrorNote, Skeleton, useLoad } from "../components/ui";
import { suggested, TONE } from "../lib/actions";
import { RULES, ruleName, teamName } from "../lib/explain";
import { num, plural } from "../lib/format";
import { useLive } from "../live";
import { hrefFor } from "../route";
import { CampaignReviewPanel } from "./CampaignReview";

const PAGE = 25;
const link = (campaign: string, team?: string) => hrefFor({ page: "campaigns", flag: null, campaign, team });
const problemLink = (campaign: string, problem: string) =>
  hrefFor({ page: "campaigns", flag: null, campaign, problem });
const day = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
const lastDay = (c: Pick<CampaignSummary, "end" | "source">) =>
  c.source === "hcm" ? new Date(Date.parse(`${c.end}T00:00:00Z`) - 86400000).toISOString().slice(0, 10) : c.end;
const dates = (c: Pick<CampaignSummary, "start" | "end" | "source">) =>
  c.start === lastDay(c) ? day(c.start) : `${day(c.start)} to ${day(lastDay(c))}`;
type From = CampaignSummary["source"];
/** HCM campaigns also give bed nets to adults, so the rule cannot say "child" there. */
const problemName = (rule: string, source: From) =>
  source === "hcm" && rule === "DUPLICATE_BENEFICIARY" ? "Same person twice" : ruleName(rule);
/** A share or rate that is above zero is never shown as 0. */
const small = (n: number) => (n < 0.1 ? "under 0.1" : num(n, n < 10 ? 1 : 0));
/** The engine sends null for a count of 1 to 4 in HCM data, so that no figure points at one person. */
const few = (n: Count) => (n === null ? "fewer than 5" : num(n));
const fewOf = (n: Count, one: string) => (n === null ? `fewer than 5 ${one}s` : plural(n, one));
const shownTeam = (t: { id: string; name: string }) => (t.id.startsWith("T-") ? teamName(t.id) : t.name);

/** One fixed colour per kind of campaign, so campaigns for the same disease read as one group. */
const DISEASE: Record<string, string> = {
  Azithromycin: "azithromycin",
  "Seasonal malaria": "malaria",
  "Bed nets": "nets",
};
const disease = (type: string) => `disease ${DISEASE[type] ?? "other"}`;
const DiseaseName = ({ type }: { type: string }) => (
  <span className={`${disease(type)} dname`}>
    <i aria-hidden="true" />
    {type}
  </span>
);
function ActionTag({ rule }: { rule: string }) {
  const a = suggested(rule);
  return a && <Chip tone={TONE[a.kind]}>{a.kind}</Chip>;
}

const PRIVACY =
  'No single worker is shown. A count of 1 to 4 is shown as "few", and teams with fewer than 5 workers are not listed.';

/** Where a problem likely sits, in a few words. The limits are in app/campaigns.py. */
function where(p: Spread & { workers_pct?: Count }): { title: string; note: string; next: string } {
  const high = p.areas.filter((a) => a.high).length;
  const areas = high ? `${plural(high, "district")} well above average` : "";
  const names = p.areas.filter((a) => a.high).map((a) => a.name);
  const start =
    names.length > 5
      ? `Start with ${names.slice(0, 5).join(", ")} and ${num(names.length - 5)} more.`
      : `Start with ${names.join(", ").replace(/, ([^,]*)$/, " and $1")}.`;
  const half = `half the flags from ${fewOf(p.half_from, "worker")}`;
  switch (p.pattern) {
    case "few_workers":
      return {
        title: "A few workers",
        note: half,
        next: `Half the flags come from ${fewOf(p.half_from, "worker")}. Speak to them first; training for everyone may not be needed.`,
      };
    case "most_workers":
      return {
        title: "Most workers",
        note: areas,
        next: `${typeof p.workers_pct !== "number" ? "Most" : `${small(p.workers_pct)}% of`} workers have this. Look at the process or the timings, not at single workers.`,
      };
    case "few_areas":
      return { title: "A few districts", note: areas, next: start };
    case "spread":
      return {
        title: "Spread out",
        note: areas || half,
        next: high ? start : "Start with the teams at the top of the list.",
      };
    default:
      return { title: "Too few to tell", note: "", next: "Look at the flags one by one." };
  }
}

/** One small bar per district, highest first. */
function MiniBars({ areas, label }: { areas: Spread["areas"]; label: string }) {
  const top = Math.max(...areas.map((a) => a.per_1000 ?? 0));
  const high = areas.filter((a) => a.high).length;
  return (
    <span
      className="mini"
      role="img"
      aria-label={`${label}: ${plural(areas.length, "district")}, ${high ? `${num(high)} well above average` : "none marked as well above average"}`}
    >
      {areas.map((a) => (
        <span key={a.id} title={`${a.name}: ${rateText(a)} per 1,000 deliveries`}>
          <i className={a.high ? "high" : ""} style={{ height: `${top ? (100 * (a.per_1000 ?? 0)) / top : 0}%` }} />
        </span>
      ))}
    </span>
  );
}

/** The rate of a group with `count` flags. The engine rounds it, so a few flags in a million deliveries arrive as 0. */
const rateText = (g: { count: Count; per_1000: number | null }) =>
  g.count === null ? "few" : g.per_1000 === null ? "-" : g.count === 0 ? "0" : small(g.per_1000);

interface Bar {
  key: string;
  name: ReactNode;
  value: number;
  text: string;
  high?: boolean;
}
function BarList({ bars, label }: { bars: Bar[]; label: string }) {
  const top = Math.max(...bars.map((b) => b.value), 0);
  return (
    <ul className="barlist" aria-label={label}>
      {bars.map((b) => (
        <li key={b.key}>
          <span>{b.name}</span>
          <span className="pbar" aria-hidden="true">
            <i className={b.high ? "high" : ""} style={{ width: `${top ? (100 * b.value) / top : 0}%` }} />
          </span>
          <b>{b.text}</b>
        </li>
      ))}
    </ul>
  );
}

/** A number with a bar behind it, compared with the highest in its column. Zero stays blank. */
function BarCell({ n, top }: { n: Count; top: number }) {
  if (n === null) return <span className="muted">few</span>;
  if (!n) return <span className="sr">0</span>;
  return (
    <span className="barcell">
      <span>{num(n)}</span>
      <span className="pbar" aria-hidden="true">
        <i style={{ width: `${(100 * n) / top}%` }} />
      </span>
    </span>
  );
}

function Source({ source }: { source: CampaignSummary["source"] }) {
  return source === "hcm" ? <Chip tone="green">HCM data</Chip> : <Chip>Simulated</Chip>;
}

function Trail({ children }: { children: ReactNode }) {
  return (
    <nav className="trail" aria-label="You are here">
      {children}
    </nav>
  );
}

/** One bar per problem. The bars compare the problems of this group with each other. */
export function ProblemBars({ problems, workers, source }: { problems: Problem[]; workers: number; source: From }) {
  const top = problems[0]?.count ?? 1;
  if (!problems.length) return <p className="muted">No flags that need action.</p>;
  return (
    <ul className="problems">
      {problems.map((p) => (
        <li key={p.rule_id}>
          <div className="row between tight">
            <b>{problemName(p.rule_id, source)}</b>
            <span>{fewOf(p.count, "flag")}</span>
          </div>
          <span className="pbar" aria-hidden="true">
            <i style={{ width: `${Math.max(1, (100 * (p.count ?? 0)) / top)}%` }} />
          </span>
          <span className="muted small">
            {few(p.workers)} of {plural(workers, "worker")}
            {p.workers_pct !== null && ` (${small(p.workers_pct)}%)`}
            {p.per_1000 !== null && `, ${small(p.per_1000)} per 1,000 deliveries`}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Action({ problems, source }: { problems: Problem[]; source: From }) {
  return (
    <section className="c pad" aria-label="Suggested actions">
      <h2>What could reduce this</h2>
      {problems.length === 0 && <p>Nothing to suggest.</p>}
      <ol className="actions">
        {problems.slice(0, 3).map((p) => {
          const a = suggested(p.rule_id);
          return (
            a && (
              <li key={p.rule_id}>
                <div className="row tight">
                  <b>{problemName(p.rule_id, source)}</b>
                  <ActionTag rule={p.rule_id} />
                </div>
                <p>{a.text}</p>
              </li>
            )
          );
        })}
      </ol>
    </section>
  );
}

function NotChecked({ rules, source }: { rules: string[]; source: CampaignSummary["source"] }) {
  if (!rules.length) return null;
  return (
    <Disclosure summary={`Not checked for this campaign: ${plural(rules.length, "rule")}`}>
      <p>
        {rules.map((r) => ruleName(r)).join(", ")}.
        {source === "hcm" &&
          " The data is missing, or was left out to protect families. This does not mean there were no problems of this kind."}
      </p>
    </Disclosure>
  );
}

const Loading = () => (
  <div className="c pad" role="status" aria-label="Loading">
    <Skeleton lines={5} />
  </div>
);

// ---------------------------------------------------------------- all campaigns
type Sort = "newest" | "rate";
const rate = (c: Pick<CampaignSummary, "problems">) => c.problems.reduce((n, p) => n + (p.per_1000 ?? 0), 0);
/** Four steps of one colour. The limits are flags per 1,000 deliveries. */
const HEAT = ["under 1", "1 to 5", "5 to 20", "20 or more"];
export const heat = (n: number) => (n < 1 ? 0 : n < 5 ? 1 : n < 20 ? 2 : 3);

/** Campaigns of the same disease type together; the group with the first campaign in the chosen order comes first. */
export function groupByType(rows: CampaignSummary[]): [string, CampaignSummary[]][] {
  const groups = new Map<string, CampaignSummary[]>();
  for (const c of rows) groups.set(c.type, [...(groups.get(c.type) ?? []), c]);
  return [...groups];
}

function HeatTable({ rows }: { rows: CampaignSummary[] }) {
  const rules = RULES.filter((r) => rows.some((c) => c.problems.some((p) => p.rule_id === r)));
  return (
    <div className="scroll">
      <table className="t heat" aria-label="HCM campaigns">
        <thead>
          <tr>
            <th scope="col">Campaign</th>
            {rules.map((r) => (
              <th scope="col" key={r}>
                {problemName(r, "hcm")}
              </th>
            ))}
            <th scope="col" className="r">
              Workers with a flag
            </th>
            <th scope="col" className="r">
              Deliveries
            </th>
          </tr>
        </thead>
        {groupByType(rows).map(([type, group]) => (
          <tbody key={type} className={disease(type)}>
            <tr className="dgroup">
              <th scope="rowgroup" colSpan={rules.length + 3}>
                <DiseaseName type={type} /> <span className="muted">{plural(group.length, "campaign")}</span>
              </th>
            </tr>
            {group.map((c) => (
              <tr key={c.id}>
                <th scope="row">
                  <a href={link(c.id)}>{c.name}</a>
                  <div className="muted small">{dates(c)}</div>
                </th>
                {rules.map((r) => {
                  const p = c.problems.find((x) => x.rule_id === r);
                  return (
                    <td key={r}>
                      {p ? (
                        <a
                          className={`cell h${heat(p.per_1000 ?? 0)}`}
                          href={problemLink(c.id, r)}
                          title={`${fewOf(p.count, "flag")}, ${few(p.workers)} of ${plural(c.workers, "worker")}`}
                          aria-label={`${c.name}, ${problemName(r, "hcm")}: ${rateText(p)} per 1,000 deliveries`}
                        >
                          {rateText(p)}
                        </a>
                      ) : (
                        <span className="muted">None</span>
                      )}
                    </td>
                  );
                })}
                <td className="r">
                  {c.flagged_workers === null ? "few" : `${num((100 * c.flagged_workers) / c.workers)}%`}
                </td>
                <td className="r">{num(c.deliveries)}</td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}

function Tile({ label, value, note, href }: { label: string; value: string; note: string; href?: string }) {
  const inside = (
    <>
      <span className="d">{label}</span>
      <span className={value.length > 12 ? "v words" : "v"}>{value}</span>
      <span className="d">{note}</span>
    </>
  );
  return href ? (
    <a className="c tile solid" href={href}>
      {inside}
    </a>
  ) : (
    <div className="c tile">{inside}</div>
  );
}

function Tiles({ real, waiting }: { real: CampaignSummary[]; waiting: number }) {
  const sum = (f: (c: CampaignSummary) => number) => real.reduce((n, c) => n + f(c), 0);
  const mains = real.map((c) => c.problems[0]?.rule_id).filter((x) => x !== undefined);
  const times = (r: string) => mains.filter((x) => x === r).length;
  const main = [...new Set(mains)].sort((a, b) => times(b) - times(a))[0];
  return (
    <div className="tiles">
      <Tile
        label="Deliveries checked"
        value={num(sum((c) => c.deliveries))}
        note={`${plural(real.length, "campaign")} from HCM`}
      />
      <Tile
        label="Workers with a flag"
        value={`${num((100 * sum((c) => c.flagged_workers ?? 0)) / sum((c) => c.workers))}%`}
        note="Counted in each campaign"
      />
      {main && (
        <Tile
          label="Most common main problem"
          value={problemName(main, "hcm")}
          note={`In ${num(times(main))} of ${plural(real.length, "campaign")}`}
        />
      )}
      <Tile label="Flags waiting in running campaigns" value={num(waiting)} note="Open today" href="#/today" />
    </div>
  );
}

/** The single highest rate, said in one sentence. */
function Headline({ real }: { real: CampaignSummary[] }) {
  const all = real.flatMap((c) => c.problems.map((p) => ({ c, p })));
  const top = all.sort((a, b) => (b.p.per_1000 ?? 0) - (a.p.per_1000 ?? 0))[0];
  if (!top) return null;
  return (
    <p className="lead">
      <b>
        {problemName(top.p.rule_id, "hcm")} stands out in {top.c.name}
      </b>
      : {rateText(top.p)} flags per 1,000 deliveries, the highest here.{" "}
      <a href={problemLink(top.c.id, top.p.rule_id)}>See where it sits</a>
    </p>
  );
}

function List({ tick, waiting }: { tick: string | undefined; waiting: number }) {
  const q = useLoad(() => api.campaigns(), [], tick);
  const [sort, setSort] = useState<Sort>("newest");
  if (!q.data) return q.error ? <ErrorNote error={q.error} onRetry={() => void q.reload()} /> : <Loading />;
  const { campaigns, hcm_taken, hcm_error } = q.data;
  const real = campaigns
    .filter((c) => c.source === "hcm")
    .sort((a, b) => (sort === "rate" ? rate(b) - rate(a) : b.start.localeCompare(a.start)));
  const demo = campaigns.filter((c) => c.source === "demo");
  return (
    <>
      <div className="headline">
        <h1>Campaigns</h1>
      </div>
      {real.length > 0 && <Tiles real={real} waiting={waiting} />}
      <div className="stack">
        {hcm_error && (
          <p className="note err" role="alert">
            {hcm_error}. HCM campaigns are not shown.
          </p>
        )}
        {real.length > 0 && (
          <section className="c pad" aria-label="HCM campaigns">
            <div className="row between">
              <h2 className="flush row tight">
                Finished campaigns <Source source="hcm" />
              </h2>
              <label className="row tight small">
                Order by
                <select className="i" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                  <option value="newest">Newest first</option>
                  <option value="rate">Most flags per 1,000 deliveries</option>
                </select>
              </label>
            </div>
            <Headline real={real} />
            <p className="heatkey small" aria-label="Colour key">
              Flags per 1,000 deliveries:
              {HEAT.map((h, i) => (
                <span className={`cell h${i}`} key={h}>
                  {h}
                </span>
              ))}
            </p>
            <HeatTable rows={real} />
            <Disclosure summary="How this works">
              <p>
                Totals read from HCM
                {hcm_taken
                  ? ` on ${new Date(hcm_taken).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" })}`
                  : ""}
                . Three of our seven rules could be checked. No one has reviewed these flags, so they may include false
                alarms.
              </p>
            </Disclosure>
          </section>
        )}
        {demo.map((c) => (
          <section className={`c pad ${disease(c.type)} dcard`} aria-label="Running campaign" key={c.id}>
            <div className="row between">
              <h2 className="flush row tight">
                Running campaign <Source source="demo" />
              </h2>
              <DiseaseName type={c.type} />
            </div>
            <h3>
              <a href={link(c.id)}>{c.name}</a>
            </h3>
            <BarList
              label="Problems in the running campaign"
              bars={c.problems.map((p) => ({
                key: p.rule_id,
                name: <a href={problemLink(c.id, p.rule_id)}>{problemName(p.rule_id, c.source)}</a>,
                value: p.count ?? 0,
                text: fewOf(p.count, "flag"),
              }))}
            />
            {c.problems.length === 0 && <p className="muted">No flags that need action.</p>}
          </section>
        ))}
        {campaigns.length === 0 && <Empty title="No campaigns yet">They appear here once there is data.</Empty>}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- one campaign
const countOf = (t: CampaignTeam, rule: string): Count => {
  const p = t.problems.find((x) => x.rule_id === rule);
  return p ? p.count : 0;
};

/** The rows to show, most of the chosen problem first. "" means all problems together. */
export function rankTeams(teams: CampaignTeam[], rule: string): CampaignTeam[] {
  const n = (t: CampaignTeam) => (rule ? (countOf(t, rule) ?? 1) : t.flags); // "few" ranks below every number shown
  return teams.filter((t) => !rule || n(t) > 0).sort((a, b) => n(b) - n(a) || a.name.localeCompare(b.name));
}

/** What to do first: fixed advice for where each problem sits, and an AI review if the manager asks for one. */
function Improve({ campaign: c }: { campaign: CampaignDetail }) {
  const { state } = useLive();
  const told = c.problems.filter((p) => p.pattern !== "too_few").slice(0, 3);
  return (
    <section className="c pad" aria-label="How to improve this campaign">
      <h2>How to improve this campaign</h2>
      {told.length === 0 ? (
        <p className="muted">Too few flags for campaign advice. Look at the flags one by one.</p>
      ) : (
        <ol className="actions">
          {told.map((p) => (
            <li key={p.rule_id}>
              <div className="row tight">
                <b>{problemName(p.rule_id, c.source)}</b>
                <ActionTag rule={p.rule_id} />
              </div>
              <p>
                {where(p).next} {suggested(p.rule_id)?.text}
              </p>
            </li>
          ))}
        </ol>
      )}
      {state?.user.role === "manager" && <CampaignReviewPanel campaign={c.id} figures={c.flags} />}
    </section>
  );
}

function OneCampaign({ id, tick }: { id: string; tick: string | undefined }) {
  const q = useLoad(() => api.campaign(id), [id], tick);
  const [rule, setRule] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const c = q.data;
  if (!c) return q.error ? <ErrorNote error={q.error} onRetry={() => void q.reload()} /> : <Loading />;
  const teams = rankTeams(c.team_list, rule);
  const most = (r: string) =>
    Math.max(...c.team_list.map((t) => t.problems.find((p) => p.rule_id === r)?.count ?? 0), 1);
  return (
    <>
      <Trail>
        <a href={hrefFor({ page: "campaigns", flag: null })}>Campaigns</a>
      </Trail>
      <div className="headline">
        <div>
          <h1>{c.name}</h1>
          <p className="muted row tight">
            <Source source={c.source} />
            <DiseaseName type={c.type} />
            <span>
              {dates(c)}. {plural(c.teams, "team")}, {plural(c.workers, "worker")}, {num(c.deliveries)} deliveries.
            </span>
          </p>
        </div>
      </div>
      <div className="stack">
        <section className="c pad" aria-label="Problems in this campaign">
          <h2>Which problems happen most, and where</h2>
          {c.problems.length === 0 ? (
            <p className="muted">No flags that need action.</p>
          ) : (
            <>
              <div className="scroll">
                <table className="t">
                  <thead>
                    <tr>
                      <th scope="col">Problem</th>
                      <th scope="col" className="r">
                        Flags
                      </th>
                      <th scope="col">Workers affected</th>
                      <th scope="col">By district</th>
                      <th scope="col">Where it likely sits</th>
                      <th scope="col">Kind of action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {c.problems.map((p) => {
                      const w = where(p);
                      return (
                        <tr key={p.rule_id}>
                          <th scope="row">
                            <a href={problemLink(c.id, p.rule_id)}>{problemName(p.rule_id, c.source)}</a>
                          </th>
                          <td className="r">
                            <b>{few(p.count)}</b>
                            {p.count !== null && <div className="muted small">{rateText(p)} per 1,000</div>}
                          </td>
                          <td>
                            <span className="row tight nowrap">
                              <span className="pbar share" aria-hidden="true">
                                <i style={{ width: `${p.workers_pct ?? 0}%` }} />
                              </span>
                              {p.workers_pct === null ? "few" : `${small(p.workers_pct)}%`}
                            </span>
                          </td>
                          <td>
                            <MiniBars areas={p.areas} label={problemName(p.rule_id, c.source)} />
                          </td>
                          <td>
                            {w.title}
                            {w.note && <div className="muted small">{w.note}</div>}
                          </td>
                          <td>
                            <ActionTag rule={p.rule_id} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="muted small">
                Each bar is one district, highest rate first. <i className="key high" /> Orange: at least 1.5 times the
                campaign average.
              </p>
            </>
          )}
        </section>
        <Improve campaign={c} />
        <NotChecked rules={c.not_checked} source={c.source} />
        <section className="c pad" aria-label="Teams">
          <div className="row between">
            <h2 className="flush">Which teams need help first</h2>
            <label className="row tight small">
              Problem
              <select
                className="i"
                value={rule}
                onChange={(e) => {
                  setRule(e.target.value);
                  setLimit(PAGE);
                }}
              >
                <option value="">All problems</option>
                {c.problems.map((p) => (
                  <option key={p.rule_id} value={p.rule_id}>
                    {problemName(p.rule_id, c.source)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {teams.length > 0 && (
            <div className="scroll">
              <table className="t">
                <thead>
                  <tr>
                    <th scope="col">Team</th>
                    {c.problems.map((p) => (
                      <th scope="col" className="r" key={p.rule_id}>
                        {problemName(p.rule_id, c.source)}
                      </th>
                    ))}
                    <th scope="col" className="r">
                      Flags per 1,000 deliveries
                    </th>
                    <th scope="col" className="r">
                      Workers
                    </th>
                    <th scope="col" className="r">
                      Deliveries
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {teams.slice(0, limit).map((t) => (
                    <tr key={t.id}>
                      <th scope="row">
                        <a href={link(c.id, t.id)}>{shownTeam(t)}</a>
                        <div className="muted small">{t.area}</div>
                      </th>
                      {c.problems.map((p) => (
                        <td className="r" key={p.rule_id}>
                          <BarCell n={countOf(t, p.rule_id)} top={most(p.rule_id)} />
                        </td>
                      ))}
                      <td className="r">{num(rate(t), 1)}</td>
                      <td className="r">{num(t.workers)}</td>
                      <td className="r">{num(t.deliveries)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {c.teams_hidden > 0 && (
            <p className="muted small">
              {plural(c.teams_hidden, "team")} with fewer than 5 workers {c.teams_hidden === 1 ? "is" : "are"} not
              listed, to protect the workers. They are counted in the totals above.
            </p>
          )}
          {teams.length > limit && (
            <div className="row between gap-small">
              <span className="muted small">
                Showing {num(limit)} of {num(teams.length)} teams
              </span>
              <button className="s" onClick={() => setLimit(limit + PAGE)}>
                Show more
              </button>
            </div>
          )}
          {c.source === "hcm" && (
            <Disclosure summary="What is a team here?">
              <p>
                Everyone who recorded deliveries under the same work site in HCM. Numbers replace the real names of
                sites and districts. {PRIVACY}
              </p>
            </Disclosure>
          )}
        </section>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- one problem
const bars = (groups: Group[], name: (g: Group) => ReactNode): Bar[] =>
  groups.map((g) => ({ key: g.id, name: name(g), value: g.count ?? 0, text: few(g.count) }));

function OneProblem({ id, rule, tick }: { id: string; rule: string; tick: string | undefined }) {
  const q = useLoad(() => api.campaignProblem(id, rule), [id, rule], tick);
  const p = q.data;
  if (!p) return q.error ? <ErrorNote error={q.error} onRetry={() => void q.reload()} /> : <Loading />;
  const w = where({
    ...p,
    workers_pct: p.flagged_workers === null ? null : (100 * p.flagged_workers) / Math.max(1, p.workers),
  });
  const a = suggested(rule);
  const known = p.pattern !== "too_few";
  const high = p.areas.filter((x) => x.high).length;
  const here = p.rounds.findIndex((r) => r.id === id);
  const before = p.rounds[here - 1];
  return (
    <>
      <Trail>
        <a href={hrefFor({ page: "campaigns", flag: null })}>Campaigns</a>
        <span aria-hidden="true">/</span>
        <a href={link(id)}>{p.campaign.name}</a>
      </Trail>
      <div className="headline">
        <div>
          <h1>{problemName(rule, p.campaign.source)}</h1>
          <p className="muted row tight">
            <Source source={p.campaign.source} />
            <DiseaseName type={p.campaign.type} />
            <span>
              {fewOf(p.count, "flag")}
              {p.count !== null && `, ${rateText(p)} per 1,000 deliveries`}
            </span>
          </p>
        </div>
      </div>
      {p.count === 0 ? (
        <Empty title="No flags of this kind">Nothing in this campaign needs action for this problem.</Empty>
      ) : (
        <div className="probgrid">
          <section className="c pad" aria-label="By district">
            <h2>By district</h2>
            <p className="muted small">Flags per 1,000 deliveries</p>
            <BarList
              label="Flags per 1,000 deliveries by district"
              bars={p.areas.map((x) => ({
                key: x.id,
                name: x.name,
                value: x.per_1000 ?? 0,
                text: rateText(x),
                high: x.high,
              }))}
            />
          </section>
          <div className="stack">
            {p.rounds.length > 0 && (
              <section className="c pad" aria-label="By round">
                <h2>By round</h2>
                <p className="muted small">Flags per 1,000 deliveries</p>
                <BarList
                  label="Flags per 1,000 deliveries by round"
                  bars={p.rounds.map((r) => ({
                    key: r.id,
                    name: r.id === id ? <b>{r.name}</b> : <a href={problemLink(r.id, rule)}>{r.name}</a>,
                    value: r.per_1000 ?? 0,
                    text: rateText(r),
                  }))}
                />
              </section>
            )}
            <section className="c pad" aria-label="Teams with most flags">
              <h2>Teams with most flags</h2>
              <BarList
                label="Flags by team"
                bars={bars(p.top_teams, (g) => (
                  <a href={link(id, g.id)}>{shownTeam(g)}</a>
                ))}
              />
              {p.teams_hit > p.top_teams.length && (
                <p className="muted small">
                  Top {num(p.top_teams.length)} of {num(p.teams_hit)} teams with this problem
                </p>
              )}
            </section>
            {p.campaign.source === "hcm" ? (
              <p className="muted small">{PRIVACY}</p>
            ) : (
              <section className="c pad" aria-label="Workers with most flags">
                <h2>Workers with most flags</h2>
                <BarList
                  label="Flags by worker"
                  bars={p.top_workers.map((x) => ({ key: x.id, name: x.id, value: x.count, text: num(x.count) }))}
                />
              </section>
            )}
          </div>
          <div className="stack">
            <section className="c pad" aria-label="Where it likely sits">
              <h2>Where it likely sits</h2>
              <dl className="kv">
                <div>
                  <dt>Workers with this problem</dt>
                  <dd>
                    {few(p.flagged_workers)} of {num(p.workers)}
                  </dd>
                </div>
                <div>
                  <dt>Half the flags come from</dt>
                  <dd>{fewOf(p.half_from, "worker")}</dd>
                </div>
                <div>
                  <dt>Districts well above average</dt>
                  <dd>{known && p.areas.length > 2 ? `${num(high)} of ${num(p.areas.length)}` : "Cannot tell"}</dd>
                </div>
                <div>
                  <dt>Since the round before</dt>
                  <dd>
                    {before
                      ? `${rateText(before)} to ${rateText(p)} per 1,000`
                      : p.rounds.length > 0
                        ? "First round"
                        : "No other round"}
                  </dd>
                </div>
              </dl>
              <p>
                <b>{w.title}.</b> {w.next}
              </p>
            </section>
            {a && (
              <section className="c pad" aria-label="Suggested action">
                <h2 className="row tight">
                  Suggested action <ActionTag rule={rule} />
                </h2>
                <p>{a.text}</p>
                <Disclosure summary="How this works">
                  <p>
                    {p.campaign.source === "hcm"
                      ? "The suggestion is the same text for every campaign with this problem, not AI. No one has reviewed HCM flags, so find out the cause before you act."
                      : "This is standard advice for this problem, not AI. Open the flags and find out the cause before you act."}
                  </p>
                </Disclosure>
              </section>
            )}
          </div>
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------- one team
function FlagLinks({ w, rule, top }: { w: TeamWorker; rule: string; top: number }) {
  const n = w.counts[rule] ?? 0;
  const mine = w.flags.filter((f) => f.rule_id === rule);
  if (!mine.length) return <BarCell n={n} top={top} />;
  return (
    <>
      {mine.map((f, i) => (
        <a
          key={f.id}
          href={hrefFor({ page: "flags", flag: f.id })}
          aria-label={`${w.id}, ${ruleName(rule)}: open flag`}
        >
          {i > 0 && ", "}View
        </a>
      ))}
    </>
  );
}

function OneTeam({ id, team, tick }: { id: string; team: string; tick: string | undefined }) {
  const q = useLoad(() => api.campaignTeam(id, team), [id, team], tick);
  const [limit, setLimit] = useState(PAGE);
  const t = q.data;
  if (!t) return q.error ? <ErrorNote error={q.error} onRetry={() => void q.reload()} /> : <Loading />;
  return (
    <>
      <Trail>
        <a href={hrefFor({ page: "campaigns", flag: null })}>Campaigns</a>
        <span aria-hidden="true">/</span>
        <a href={link(id)}>{t.campaign.name}</a>
      </Trail>
      <div className="headline">
        <div>
          <h1>{shownTeam(t)}</h1>
          <p className="muted row tight">
            <Source source={t.campaign.source} />
            <span>
              {t.area}. {plural(t.workers, "worker")}, {num(t.deliveries)} deliveries.
            </span>
          </p>
        </div>
      </div>
      <div className="stack">
        <div className="pairgrid">
          <section className="c pad" aria-label="Problems in this team">
            <h2>Which problems happen most</h2>
            <ProblemBars problems={t.problems} workers={t.workers} source={t.campaign.source} />
          </section>
          <Action problems={t.problems} source={t.campaign.source} />
        </div>
        {t.campaign.source === "hcm" ? (
          <p className="muted small">{PRIVACY}</p>
        ) : (
          <section className="c pad" aria-label="Workers">
            <h2>Workers to speak to first</h2>
            <div className="scroll">
              <table className="t">
                <thead>
                  <tr>
                    <th scope="col">Worker</th>
                    {t.problems.map((p) => (
                      <th scope="col" className="r" key={p.rule_id}>
                        {problemName(p.rule_id, t.campaign.source)}
                      </th>
                    ))}
                    <th scope="col" className="r">
                      Deliveries
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {t.worker_list.slice(0, limit).map((w) => (
                    <tr key={w.id}>
                      <th scope="row">{w.id}</th>
                      {t.problems.map((p) => (
                        <td className="r" key={p.rule_id}>
                          <FlagLinks
                            w={w}
                            rule={p.rule_id}
                            top={Math.max(...t.worker_list.map((x) => x.counts[p.rule_id] ?? 0))}
                          />
                        </td>
                      ))}
                      <td className="r">{num(w.deliveries)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {t.worker_list.length > limit && (
              <button className="s gap-small" onClick={() => setLimit(limit + PAGE)}>
                Show more
              </button>
            )}
          </section>
        )}
      </div>
    </>
  );
}

export function Campaigns({ campaign, team, problem }: { campaign?: string; team?: string; problem?: string }) {
  const { state } = useLive();
  // The demo day moves on, so load again when its flags change.
  const tick = state?.flags.map((f) => `${f.id}${f.status}`).join();
  if (campaign && problem)
    return <OneProblem key={`${campaign}/${problem}`} id={campaign} rule={problem} tick={tick} />;
  if (campaign && team) return <OneTeam key={`${campaign}/${team}`} id={campaign} team={team} tick={tick} />;
  if (campaign) return <OneCampaign key={campaign} id={campaign} tick={tick} />;
  return <List tick={tick} waiting={state?.flags.filter((f) => f.status === "OPEN").length ?? 0} />;
}
