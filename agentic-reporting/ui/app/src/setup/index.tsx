/** @jsxImportSource preact */
/* Setting reports up and sending them, finished campaigns, and the ways to send: #/templates, #/setup/<type or report>, #/campaigns, #/integrations.
   Frame, sign-in and person are the app's own. The rights come from the server with every answer (server/setup). */
import { useEffect } from "preact/hooks";
import { person } from "../access.ts";
import { List } from "./list.tsx";
import { Campaigns, Channels } from "./rest.tsx";
import { SetUp } from "./setup.tsx";
import "./setup.css";

export type SetupPlace = "templates" | "campaigns" | "integrations";
/** What an address under #/setup/ names: a type or a report, its preview, and the campaign. */
export const named = (hash: string) => { const m = /^#\/setup\/([\w-]+)(\/preview)?(?:\?campaign=(.+))?/.exec(hash); return m && { id: m[1]!, look: !!m[2], campaign: m[3] ? decodeURIComponent(m[3]) : "" }; };
export default function Setup({ at, hash }: { at: SetupPlace; hash: string }) {
  const m = named(hash), me = person.value.id;
  useEffect(() => { document.body.classList.toggle("dg-focused", !!m); if (!m) document.querySelector<HTMLElement>("h1")?.focus(); return () => document.body.classList.remove("dg-focused"); }, [hash]);
  return <div class={`dg-page setup ${m ? "one" : ""}`}>{m ? <SetUp key={me + m.id + m.campaign} id={m.id} look={m.look} start={m.campaign} /> : at === "campaigns" ? <Campaigns key={me} /> : at === "integrations" ? <Channels key={me} /> : <List key={me} />}</div>;
}
