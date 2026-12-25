/* The first thing somebody sees where only a sign-in counts. Nothing is asked in anyone's name before. */
import { here } from "./base.ts";
import { MARK } from "./frame/frame.mjs";
import * as g from "./guide/store.ts";
import { door, label } from "./access.ts";
import "./signin.css";

export function SignIn() {
  const t = g.s.value, next = location.pathname + location.search + location.hash, deep = /^\/?$/.test(here()) && !location.search && /^(#\/(home)?)?$/.test(location.hash) ? "" : t.doorBack;
  return <main id="main" className="si"><section>
    <p className="si-mark"><i dangerouslySetInnerHTML={{ __html: MARK }} />{label.value}</p>
    <h1>{t.app}</h1><p>{t.doorSay}</p>{deep && <p>{deep}</p>}
    {door.value === "down" ? <><p role="alert">{t.doorDown}</p><button className="btn primary" onClick={() => location.reload()}>{t.retry}</button></> : <a className="btn primary" href={"/auth/login?" + new URLSearchParams({ next })}>{t.signIn}</a>}
    <button className="link" lang={g.lang.value === "fr" ? "en" : "fr"} onClick={() => { g.lang.value = g.lang.value === "fr" ? "en" : "fr"; }}>{g.lang.value === "fr" ? "English" : "Français"}</button>
  </section></main>;
}
