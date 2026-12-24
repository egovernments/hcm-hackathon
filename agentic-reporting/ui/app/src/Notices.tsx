/* Two lines under the bar, only when they matter: the person's work can't be kept just now, or this browser holds work from before they signed in. */
import { useLayoutEffect, useRef, useState } from "react";
import { gate, signedIn, whoIsSignedIn } from "./access.ts";
import * as g from "./guide/store.ts";
import { dropOld, keepOld, old, shared } from "./mine.ts";
import { trouble } from "./trouble.ts";
import { newer, reload } from "./version.ts";

const n = (x: number, one: string, more: string) => `${x} ${x === 1 ? one : more}`;
const EN = {
  signin: "Your sign-in has ended. Sign in again in a new tab and this page carries on, with what you typed.", again: "Sign in again", away: "Sign-in is not available right now. Try again shortly. What you typed stays on this page.", retry: "Try again",
  lost: "We can't save your work just now. It is still on this page, and we keep trying.", big: "This report is too big to keep as a draft. Save it, or take out some parts.",
  other: "Someone else is signed in in this browser now. What is on this page can't be saved to their account.", reload: "Reload the page",
  unread: "We can't read your unfinished work just now, so new drafts are not kept. Reload the page to try again.",
  before: "This browser holds work from before you signed in:", yours: "Is it yours?", keep: "Keep it in my account", drop: "Delete it", leave: "Leave it here", sure: "Delete it for good?", yes: "Yes, delete", no: "No",
  draft: (t: string) => `the unfinished report “${t}”`, saved: (x: number) => n(x, "saved report", "saved reports"), turns: (x: number) => n(x, "question in Ask", "questions in Ask"), kept: "It is in your account now.", and: " and ",
  newer: "There is a new version of this page.", dialog: "Finish or close the open window first.", box: "Your question in the chat isn't sent yet. Send it or clear it first.", unsaved: "Your work isn't saved yet. Wait a moment, or save the report first.",
};
const FR: typeof EN = {
  signin: "Votre session est terminée. Reconnectez-vous dans un nouvel onglet : cette page continue, avec ce que vous avez écrit.", again: "Se reconnecter", away: "La connexion n’est pas disponible pour le moment. Réessayez dans un instant. Ce que vous avez écrit reste sur cette page.", retry: "Réessayer",
  lost: "Nous ne pouvons pas enregistrer votre travail pour le moment. Il est encore sur cette page et nous réessayons.", big: "Ce rapport est trop grand pour un brouillon. Enregistrez-le ou retirez des parties.",
  other: "Une autre personne est maintenant connectée dans ce navigateur. Le contenu de cette page ne peut pas être enregistré dans son compte.", reload: "Recharger la page",
  unread: "Nous ne pouvons pas lire votre travail en cours, donc les nouveaux brouillons ne sont pas gardés. Rechargez la page pour réessayer.",
  before: "Ce navigateur contient du travail d’avant votre connexion :", yours: "Est-ce le vôtre ?", keep: "Garder dans mon compte", drop: "Supprimer", leave: "Laisser ici", sure: "Supprimer définitivement ?", yes: "Oui, supprimer", no: "Non",
  draft: (t) => `le rapport non terminé « ${t} »`, saved: (x) => n(x, "rapport enregistré", "rapports enregistrés"), turns: (x) => n(x, "question dans Demander", "questions dans Demander"), kept: "C’est maintenant dans votre compte.", and: " et ",
  newer: "Il existe une nouvelle version de cette page.", dialog: "Terminez ou fermez d’abord la fenêtre ouverte.", box: "Votre question dans le chat n’est pas encore envoyée. Envoyez-la ou effacez-la d’abord.", unsaved: "Votre travail n’est pas encore enregistré. Attendez un instant ou enregistrez d’abord le rapport.",
};
/** Covers the whole page, open windows too: the figures under it belong to the person who was signed in. */
function Ended({ say, again }: { say: string; again: string }) {
  const box = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => { document.documentElement.classList.add("covered"); box.current?.showModal(); return () => document.documentElement.classList.remove("covered"); }, []);
  return <dialog ref={box} className="ended-cover" aria-label={again} onCancel={(e) => e.preventDefault()}><div><p role="alert">{say}</p><a className="btn primary" href="/auth/login" target="_blank" rel="noopener">{again}</a></div></dialog>;
}
export function Notices() {
  const t = g.lang.value === "fr" ? FR : EN, bad = trouble.value, o = old.value, [busy, setBusy] = useState(false), [sure, setSure] = useState(false), [away, setAway] = useState(false);
  if (gate.value === "ended") return <Ended say={t.signin} again={t.again} />;
  if (gate.value === "away") return <div className="notice bad" role="alert"><p>{t.away}</p><button className="btn small" onClick={() => whoIsSignedIn()}>{t.retry}</button></div>;
  if (bad) return <div className="notice bad" role="alert"><p>{t[bad]}</p>{bad === "signin" ? <a className="btn small" href={signedIn.value ? "/auth/login" : "/"} target="_blank" rel="noopener">{t.again}</a> : (bad === "other" || bad === "unread") && <button className="btn small" onClick={() => location.reload()}>{t.reload}</button>}</div>;
  if ((!o || away) && newer.value) return <div className="notice" role="status"><p>{t.newer}</p><button className="btn small" onClick={async () => { const no = await reload(); if (no) g.toast(t[no]); }}>{t.reload}</button></div>;
  if (!o || away) return null;
  const what = [...o.drafts.map((d) => t.draft(d.title || "Untitled report")), o.saved.length && t.saved(o.saved.length), o.turns.length && t.turns(o.turns.length)].filter(Boolean) as string[];
  const keep = async () => { setBusy(true); try { await keepOld(); g.toast(t.kept); } catch { /* the line above says why; the browser still has it */ } setBusy(false); };
  return <div className="notice" role="region" aria-label={t.before}><p>{t.before} {what.slice(0, -1).join(", ")}{what.length > 1 ? t.and : ""}{what.at(-1)}. {sure ? t.sure : t.yours}</p>
    {sure ? <><button className="btn small" onClick={dropOld}>{t.yes}</button><button className="btn small quiet" onClick={() => setSure(false)}>{t.no}</button></>
      : <><button className="btn small" disabled={busy} onClick={keep}>{t.keep}</button><button className="btn small quiet" disabled={busy} onClick={() => setSure(true)}>{t.drop}</button>{!shared.value && <button className="btn small quiet" disabled={busy} onClick={() => setAway(true)}>{t.leave}</button>}</>}</div>;
}
