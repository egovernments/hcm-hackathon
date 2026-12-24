/* "Ask about this report" on a reading page: v1's own chat panel, loaded only after a tap (page.js). It lives in a shadow root, so
   the app's styles can't touch the page and the page's can't touch the panel. page.js sends a "cr-ask" event with the report. */
import "../base.ts";
import { effect } from "@preact/signals";
import { useEffect } from "react";
import { createRoot } from "react-dom/client";
import styles from "../styles.css?inline";
import digit from "../digit.css?inline";
import chat from "../chat/chat.css?inline";
import { personId, signedIn, whoIsSignedIn } from "../access.ts";
import { startMine } from "../mine.ts";
import Panel from "../chat/Panel";
import { covers, isOpen, openChat, type Asked } from "../chat/talk.ts";

type Detail = Asked & { me: string; from?: HTMLElement };
let made = false, from: HTMLElement | undefined;
const root = document.documentElement;
function make() {
  if (made) return; made = true;
  const host = document.createElement("div"), box = host.attachShadow({ mode: "open" }), css = document.createElement("style"), at = document.createElement("div");
  css.textContent = `:host{all:initial;--ch-top:0px}.visually-hidden{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}${[styles, digit, chat].join("\n").replace(/:root/g, ":host")}`; at.dataset.theme = "digit"; at.lang = "en";
  host.dataset.askPanel = ""; box.append(css, at); document.body.append(host); createRoot(at).render(<Wrap />);
  // The page moves over on a wide screen, as in the app. Closing gives the focus back to what was tapped.
  let was = false; effect(() => { const open = isOpen.value; root.classList.toggle("rd-asking", open && !covers()); if (was && !open) from?.focus({ preventScroll: true }); was = open; });
}
function Wrap() { useEffect(() => { document.dispatchEvent(new Event("cr-ask-ready")); }, []); return <Panel />; }
const who = whoIsSignedIn().then(() => startMine(1, 2500)).catch(() => {});
async function take(d: Detail) { await who; if (!signedIn.value && d.me) personId.value = d.me; from = d.from; make(); await openChat(d); }
addEventListener("cr-ask", (e) => { take((e as CustomEvent<Detail>).detail); });
