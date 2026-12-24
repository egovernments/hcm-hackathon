/** @jsxImportSource preact */
import { useState } from "preact/hooks";
import { person, signedIn } from "../access.ts";
import { Crumbs, Loading, Problem, useRead } from "./bits.tsx";
import { NOT_OUTSIDE, howOften, list, longDay, type Can, type Channel, type Me, type Send } from "./net.ts";

const NEEDS: Record<string, string[]> = {
  whatsapp: ["A WhatsApp Business account for the programme", "A phone number to send from", "Message texts approved by WhatsApp", "Agreement from the people who will get the messages"],
  sms: ["A contract with an SMS provider in the country", "A sender name the networks accept", "A budget, because each message costs money", "Agreement from the people who will get the messages"],
};
export function Channels() {
  const { d, e, again } = useRead<{ me: Me; channels: Channel[]; testInbox: string | null; own?: boolean }>("channels"), [open, setOpen] = useState("");
  return <div class="dg-main">
    <div class="head"><Crumbs at={[["Home", "#/home"], ["Integrations"]]} /><h1 class="dg-title" tabIndex={-1}>Integrations</h1><p class="dg-lead">The ways reports can leave the console. Each one is set up once, and then every report can use it.</p></div>
    {e ? <Problem e={e} again={again} /> : !d ? <Loading what="Checking what is connected" /> : <>
      <div class="dg-cards">{d.channels.map((c) => { const email = c.connected; return <section class="dg-card chan">
        <h2 class="dg-h2">{c.label}</h2><p><span class={`dg-tag${email ? "" : " dg-tag-quiet"}`} data-kind={email ? "success" : undefined}>{email ? "Connected to the test inbox" : "Not connected"}</span></p>
        {email ? <><p>Emails go to a test inbox on this server. Nobody outside gets them.</p>{d.testInbox ? <a class="dg-btn dg-btn-small" href={d.testInbox} target="_blank" rel="noreferrer">{d.own ? "Open Your Inbox" : "Open Test Inbox"}</a> : <p class="q">Test inbox: {NOT_OUTSIDE}</p>}</>
          : <><p>Reports can't be sent this way yet. In a report's setup you can see what the message would say.</p><button class="dg-btn dg-btn-small" aria-expanded={open === c.key} onClick={() => setOpen(open === c.key ? "" : c.key)}>{open === c.key ? "Hide What It Needs" : "See What It Needs"}</button>{open === c.key && <ul>{(NEEDS[c.key] ?? []).map((n) => <li>{n}</li>)}</ul>}</>}
      </section>; })}</div>
      <div class="dg-alert"><strong>This prototype takes no passwords or keys</strong><p>In real use, an administrator would enter them here once, and nobody could read them back.</p></div></>}
  </div>;
}

type Done = { id: string; name: string; type: string; start: string; end: string; cycles: number; status: string; statusWord: string; line: string; href: string; sends: Send[] };
export function Campaigns() {
  const { d, e, again } = useRead<{ me: Me; can: Can; area: string; campaigns: Done[] }>("campaigns"), as = signedIn.value ? "" : `?as=${encodeURIComponent(person.value!.id)}`;
  return <div class="dg-main">
    <div class="head"><Crumbs at={[["Home", "#/home"], ["My campaigns"]]} /><h1 class="dg-title" tabIndex={-1}>My campaigns</h1><p class="dg-lead">Finished campaigns{d ? ` in ${d.area}` : ""}, and what came of them.</p></div>
    {e ? <Problem e={e} again={again} /> : !d ? <Loading what="Getting your campaigns" /> : !d.campaigns.length ? <div class="dg-card dg-empty"><p>No campaign has finished in your area yet.</p></div> : d.campaigns.map((c) => <section class="dg-card" aria-label={c.name}>
      <div class="dg-row"><h2 class="dg-h2">{c.name}</h2><span class="dg-tag dg-tag-quiet">Finished</span></div>
      <p class="q">{c.type}, {c.cycles === 1 ? "one round" : `${c.cycles} cycles`}, {c.start} to {c.end}</p>
      <p class="su-answer">{c.line}</p><p><span class="status" data-status={c.status}>{c.statusWord}</span></p>
      <div class="dg-row"><a class="dg-btn dg-btn-primary" href={c.href + as}>See the Report</a>{d.can.may && <a class="dg-btn" href="#/templates">Set Up Reports</a>}</div>
      {c.sends.length > 0 && <><hr class="dg-rule" /><h3 class="dg-h3">Reports being sent for this campaign</h3><ul class="plain">{c.sends.map((s) => <li><b>{s.name}</b><br />{howOften(s)}, to {list(s.toWords.map((x) => (x === "You" ? "you" : x.charAt(0).toLowerCase() + x.slice(1))))}{s.when.endsOn && `, until ${longDay(s.when.endsOn)}`}</li>)}</ul></>}
    </section>)}
    <p class="q">Planning, boundaries, delivery and the mobile app stay in the console's own pages. They are not part of this prototype.</p>
  </div>;
}
