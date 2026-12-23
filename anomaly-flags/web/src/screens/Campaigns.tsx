// Campaign -> team -> worker: which problems happen most, where, and what usually helps. HCM totals and the synthetic demo day
// are both shown, always labelled and never added together.
import { useState, type ReactNode } from "react";
import { api } from "../api/client";
import type { CampaignSummary, CampaignTeam, Problem, TeamWorker } from "../api/types";
import { Chip, Empty, ErrorNote, Skeleton, useLoad } from "../components/ui";
import { suggested } from "../lib/actions";
import { ruleName, teamName } from "../lib/explain";
import { num, plural } from "../lib/format";
import { useLive } from "../live";
import { hrefFor } from "../route";

const PAGE = 25;
const link = (campaign: string, team?: string) => hrefFor({ page: "campaigns", flag: null, campaign, team });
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
const shownTeam = (t: { id: string; name: string }) => (t.id.startsWith("T-") ? teamName(t.id) : t.name);

function Source({ source }: { source: CampaignSummary["source"] }) {
  return source === "hcm" ? <Chip tone="green">HCM data</Chip> : <Chip tone="amber">Synthetic data</Chip>;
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
  const top = problems[0]?.count ?? 0;
  if (!top) return <p className="muted">No flags that need action.</p>;
  return (
    <ul className="problems">
      {problems.map((p) => (
        <li key={p.rule_id}>
          <div className="row between tight">
            <b>{problemName(p.rule_id, source)}</b>
            <span>{plural(p.count, "flag")}</span>
          </div>
          <span className="pbar" aria-hidden="true">
            <i style={{ width: `${Math.max(1, (100 * p.count) / top)}%` }} />
          </span>
          <span className="muted small">
            {num(p.workers)} of {plural(workers, "worker")} ({small(p.workers_pct)}%)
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
      <p className="muted small">
        General suggestions for the most common problems. Find out the cause before you act.
      </p>
      {problems.length === 0 && <p>Nothing to suggest.</p>}
      <ol className="actions">
        {problems.slice(0, 3).map((p) => {
          const a = suggested(p.rule_id);
          return (
            a && (
              <li key={p.rule_id}>
                <div className="row tight">
                  <b>{problemName(p.rule_id, source)}</b>
                  <Chip tone={a.kind === "Training" ? "green" : "blue"}>{a.kind}</Chip>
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
    <p className="note small">
      <b>Not checked for this campaign:</b> {rules.map((r) => ruleName(r).toLowerCase()).join(", ")}.
      {source === "hcm" &&
        " The data is missing, or was left out to protect families. This does not mean there were no problems of this kind."}
    </p>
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

function List({ tick }: { tick: string | undefined }) {
  const q = useLoad(() => api.campaigns(), [], tick);
  const [sort, setSort] = useState<Sort>("newest");
  if (!q.data) return q.error ? <ErrorNote error={q.error} onRetry={() => void q.reload()} /> : <Loading />;
  const { campaigns, hcm_taken, hcm_error } = q.data;
  const real = campaigns
    .filter((c) => c.source === "hcm")
    .sort((a, b) => (sort === "rate" ? rate(b) - rate(a) : b.start.localeCompare(a.start)));
  const demo = campaigns.filter((c) => c.source === "demo");
  const table = (rows: CampaignSummary[], label: string) => (
    <div className="scroll">
      <table className="t" aria-label={label}>
        <thead>
          <tr>
            <th scope="col">Campaign</th>
            <th scope="col">Main problem</th>
            <th scope="col">Next most common</th>
            <th scope="col" className="r">
              Deliveries
            </th>
            <th scope="col" className="r">
              Workers
            </th>
            <th scope="col" className="r">
              Flags per 1,000 deliveries
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.id}>
              <th scope="row">
                <a href={link(c.id)}>{c.name}</a>
                <div className="muted small">
                  {c.type}, {dates(c)}
                </div>
              </th>
              <td>
                {c.problems[0] ? (
                  <>
                    <b>{problemName(c.problems[0].rule_id, c.source)}</b>
                    <div className="muted small">{plural(c.problems[0].count, "flag")}</div>
                  </>
                ) : (
                  "None"
                )}
              </td>
              <td>
                {c.problems[1] ? (
                  <>
                    {problemName(c.problems[1].rule_id, c.source)}
                    <div className="muted small">{plural(c.problems[1].count, "flag")}</div>
                  </>
                ) : (
                  "None"
                )}
              </td>
              <td className="r">{num(c.deliveries)}</td>
              <td className="r">{num(c.workers)}</td>
              <td className="r">
                <b>{num(rate(c), 1)}</b>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  return (
    <>
      <div className="headline">
        <div>
          <h1>Campaigns</h1>
          <p className="muted">See which problems happen most in each campaign, then open one to find the teams.</p>
        </div>
      </div>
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
            {table(real, "HCM campaigns")}
            <p className="muted small">
              Totals read from HCM
              {hcm_taken
                ? ` on ${new Date(hcm_taken).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" })}`
                : ""}
              . Three of our seven rules could be checked. No one has reviewed these flags, so they may include false
              alarms.
            </p>
          </section>
        )}
        {demo.length > 0 && (
          <section className="c pad" aria-label="Demo campaign">
            <h2 className="row tight">
              Demo day <Source source="demo" />
            </h2>
            {table(demo, "Demo campaign")}
            <p className="muted small">
              All seven rules, with single flags that supervisors review. Flags dismissed as false alarms are left out.
            </p>
          </section>
        )}
        {campaigns.length === 0 && <Empty title="No campaigns yet">They appear here once there is data.</Empty>}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- one campaign
/** The rows to show, most of the chosen problem first. "" means all problems together. */
export function rankTeams(teams: CampaignTeam[], rule: string): CampaignTeam[] {
  const n = (t: CampaignTeam) => (rule ? (t.problems.find((p) => p.rule_id === rule)?.count ?? 0) : t.flags);
  return teams.filter((t) => !rule || n(t) > 0).sort((a, b) => n(b) - n(a) || a.name.localeCompare(b.name));
}

function OneCampaign({ id, tick }: { id: string; tick: string | undefined }) {
  const q = useLoad(() => api.campaign(id), [id], tick);
  const [rule, setRule] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const c = q.data;
  if (!c) return q.error ? <ErrorNote error={q.error} onRetry={() => void q.reload()} /> : <Loading />;
  const teams = rankTeams(c.team_list, rule);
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
            <span>
              {c.type}, {dates(c)}. {plural(c.teams, "team")}, {plural(c.workers, "worker")}, {num(c.deliveries)}{" "}
              deliveries.
            </span>
          </p>
        </div>
      </div>
      <div className="stack">
        <div className="pairgrid">
          <section className="c pad" aria-label="Problems in this campaign">
            <h2>Which problems happen most</h2>
            <ProblemBars problems={c.problems} workers={c.workers} source={c.source} />
          </section>
          <Action problems={c.problems} source={c.source} />
        </div>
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
          <div className="scroll">
            <table className="t">
              <thead>
                <tr>
                  <th scope="col">Team</th>
                  <th scope="col">Main problem</th>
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
                    <td>{t.problems[0] ? problemName(t.problems[0].rule_id, c.source) : "None"}</td>
                    {c.problems.map((p) => (
                      <td className="r" key={p.rule_id}>
                        {num(t.problems.find((x) => x.rule_id === p.rule_id)?.count ?? 0)}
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
            <p className="muted small">
              A team here is everyone who recorded deliveries under the same work site in HCM. Numbers replace the real
              names of sites and districts.
            </p>
          )}
        </section>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- one team
function FlagLinks({ w, rule }: { w: TeamWorker; rule: string }) {
  const n = w.counts[rule] ?? 0;
  const mine = w.flags.filter((f) => f.rule_id === rule);
  if (!mine.length) return <>{num(n)}</>;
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
                        <FlagLinks w={w} rule={p.rule_id} />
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
          {t.campaign.source === "hcm" && (
            <p className="muted small">
              Worker numbers were made for this page and cannot be traced to a person here. Single flags are not
              available for HCM campaigns yet.
            </p>
          )}
        </section>
      </div>
    </>
  );
}

export function Campaigns({ campaign, team }: { campaign?: string; team?: string }) {
  const { state } = useLive();
  // The demo day moves on, so load again when its flags change.
  const tick = state?.flags.map((f) => `${f.id}${f.status}`).join();
  if (campaign && team) return <OneTeam key={`${campaign}/${team}`} id={campaign} team={team} tick={tick} />;
  if (campaign) return <OneCampaign key={campaign} id={campaign} tick={tick} />;
  return <List tick={tick} />;
}
