/** @jsxImportSource preact */
/* How a conversation looks, the same in Campaign reports, on a reading page and in Report setup.
   The app has React's JSX types and Report setup Preact's, so the parts return `any`. Only looks: what is asked, stored and accepted belongs to the page around it. Words are plain text and never read as HTML. */
import { useLayoutEffect, useRef, useState } from "preact/hooks";

const PATHS = { send: "M12 19V5M5 12l7-7 7 7", stop: "M7 7h10v10H7z", fresh: "M12 5v14M5 12h14", earlier: "M12 7v5l3 2M4 12a8 8 0 1 0 2.5-5.8M4 4v4h4", full: "M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7", small: "M20 10h-6V4M14 10l6-6M4 14h6v6M10 14l-6 6", close: "M6 6l12 12M18 6 6 18", copy: "M9 9h11v11H9zM5 15H4V4h11v1", bin: "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" };
export const Icon = ({ i }: { i: keyof typeof PATHS }): any => <svg class="ch-i" viewBox="0 0 24 24" fill={i === "stop" ? "currentColor" : "none"} stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={PATHS[i]} /></svg>;

/** Where a question is written: grows with the text, and has one button that sends or stops. `word` names that button where the page wants a word instead of the arrow. */
export function Composer({ value, onInput, onSend, onStop, busy, s, word, box, children }: { value: string; onInput: (v: string) => void; onSend: () => void; onStop: () => void; busy: boolean; s: { box: string; placeholder: string; send: string; stop: string; tooLong: string }; word?: string; box?: any; children?: any }): any {
  const form = useRef<HTMLFormElement>(null), long = value.length > 2000, ready = !!value.trim() && !long;
  const fit = () => { const el = form.current?.querySelector("textarea"); if (el) { el.style.height = "auto"; el.style.height = Math.min(el.scrollHeight, 200) + "px"; } }; useLayoutEffect(fit, [value]);
  return <form class="ch-box" ref={form} onSubmit={(e) => { e.preventDefault(); if (ready && !busy) onSend(); }}>
    <textarea ref={box} rows={1} aria-label={s.box} aria-invalid={long || undefined} placeholder={s.placeholder} value={value} onFocus={fit} onInput={(e) => onInput(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (ready && !busy) onSend(); } }} />
    <div class="ch-tools"><div class="ch-sees">{children}</div>
      {busy ? <button key="stop" type="button" class="ch-send" aria-label={s.stop} title={s.stop} onClick={onStop}><Icon i="stop" /></button> : <button key="send" class={"ch-send" + (word ? " ch-word" : "")} aria-label={word ? undefined : s.send} title={word ? undefined : s.send} disabled={!ready}>{word ?? <Icon i="send" />}</button>}</div>
    {long && <p class="dg-error" role="alert">{s.tooLong}</p>}</form>;
}
export const Chips = ({ list, onPick, off }: { list: string[]; onPick: (q: string) => void; off?: boolean }): any => <ul class="ch-chips">{list.map((q) => <li key={q}><button type="button" class="ch-q" disabled={off} onClick={() => onPick(q)}>{q}</button></li>)}</ul>;
export const Asked = ({ text }: { text: string }): any => <p class="ch-me">{text}</p>;
/** What it is doing right now. */
export const Now = ({ text }: { text: string }): any => <p class="ch-line" role="status"><span class="ch-dots" aria-hidden="true"><i /><i /><i /></span>{text}</p>;

/** One sentence as it came. `mark`: the word for what the check found, or nothing where there is nothing to say. */
export type Said = { text: string; mark?: string; kind?: string; why?: any };
/** The sentences somebody should look at, each with its reason. */
const Reasons = ({ l }: { l: Said[] }) => <ul class="ch-why">{l.map((x, i) => <li key={i}>{x.kind !== "withheld" && <q>{x.text.trim().replace(/^(-|\d+\.|#+)\s+/, "").replace(/\*\*/g, "")}</q>} {x.why}</li>)}</ul>;
/** One quiet mark for a paragraph or a suggestion, however many of its sentences it is about. A press names them all. */
function Marks({ l }: { l: Said[] }) {
  const [open, setOpen] = useState(false), odd = l.filter((x) => x.mark); if (!odd.length) return null;
  return <div class="ch-check"><button type="button" class="ch-mark" data-r={odd[0].kind} aria-expanded={open} onClick={() => setOpen(!open)}>{[...new Set(odd.map((x) => x.mark))].join(", ")}</button>{open && <Reasons l={odd} />}</div>;
}
type Run = { text: string; s: Said }; type Block = { k: string; items: Run[][] };
const bold = (t: string) => t.split(/\*\*(.+?)\*\*/).map((x, i) => (i % 2 ? <strong key={i}>{x}</strong> : x)), cells = (t: string) => t.trim().replace(/^\||\|$/g, "").split("|").map((x) => x.trim());
const KIND: [string, RegExp][] = [["h", /^#{1,4}\s+/], ["ul", /^\s*[-•]\s+/], ["ol", /^\s*\d+\.\s+/], ["table", /^\s*\|(?=.*\|)/]], plain = (l: Run[]) => l.map((r) => r.text).join("");
/** One line of an answer. The very sentence the check is about has dots under it, and a press shows why. In a list the dots alone say it, so its other lines don't look doubtful too; a screen reader and a copy get the word. */
function Line({ l, listed }: { l: Run[]; listed?: boolean }) {
  const [open, setOpen] = useState<Said | null>(null), flip = (s: Said) => setOpen(open === s ? null : s);
  return <>{l.map(({ text, s }, i) => (!s.mark ? bold(text) : <span key={i}><span class="ch-said" data-r={s.kind} role="button" tabIndex={0} aria-expanded={open === s} title={s.mark} onClick={() => flip(s)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); flip(s); } }}>{bold(text.trimEnd())}{listed && <span class="ch-word-only">{"\u00a0"}({s.mark})</span>}</span>{/\s$/.test(text) && " "}</span>))}{open && <span class="ch-check"><Reasons l={[open]} /></span>}</>;
}
/** The words of an answer: paragraphs, headings, lists and small tables. Sentences arrive one by one and may share a line. */
export function Words({ l }: { l: Said[] }): any {
  const lines: Run[][] = [[]]; for (const s of l) s.text.split("\n").forEach((text, j) => { if (j) lines.push([]); if (text) lines.at(-1)!.push({ text, s }); });
  const blocks: Block[] = []; let open = false;
  for (const runs of lines) { const text = plain(runs); if (!text.trim()) { open = false; continue; } const [k, re] = KIND.find(([, r]) => r.test(text)) ?? ["p", /^/], last = blocks.at(-1);
    if (k !== "table") { let cut = re.exec(text)![0].length; for (const r of runs) { const n = Math.min(cut, r.text.length); r.text = r.text.slice(n); cut -= n; } } // the sign for a list or heading may come as a piece of its own
    if (last?.k === k && k !== "p" && k !== "h" && open) last.items.push(runs); else blocks.push({ k, items: [runs] }); open = true; }
  const items = (b: Block) => b.items.map((x, j) => <li key={j}><Line l={x} listed /></li>);
  return <div class="ch-words">{blocks.map((b, i) => <div key={i}>{b.k === "h" ? <h3><Line l={b.items[0]} /></h3> : b.k === "ul" ? <ul>{items(b)}</ul> : b.k === "ol" ? <ol>{items(b)}</ol>
    : b.k === "table" ? <Table rows={b.items.map(plain).filter((x) => !/^[\s|:-]+$/.test(x)).map(cells)} /> : <p><Line l={b.items[0]} /></p>}{!/^[uo]l$/.test(b.k) && <Marks l={[...new Set(b.items.flat().map((r) => r.s))]} />}</div>)}</div>;
}
/** A small table; the first row is its head. Columns of numbers stand to the right. */
export function Table({ rows }: { rows: string[][] }): any {
  const [head, ...body] = rows, num = head.map((_, i) => body.length > 0 && body.every((r) => /^[–-]?[\d,.\s]*%?$/.test(r[i] ?? "")));
  return <div class="ch-table" tabIndex={0} role="region" aria-label={head.join(", ")}><table><thead><tr>{head.map((h, i) => <th key={i} class={num[i] ? "num" : ""}>{h}</th>)}</tr></thead><tbody>{body.map((r, j) => <tr key={j}>{head.map((_, i) => <td key={i} class={num[i] ? "num" : ""}>{r[i]}</td>)}</tr>)}</tbody></table></div>;
}
/** Something that waits for the person's yes or no: what it is, line by line, then its buttons. Settled, it steps back. */
export const Card = ({ kicker, title, lines, state, children }: { kicker?: string; title?: string; lines: { text: string; op?: string; said?: Said }[]; state?: string; children: any }): any => <article class="ch-ask" data-state={state ?? "open"}>
  {kicker && <p class="ch-kicker">{kicker}</p>}{title && <h3>{title}</h3>}{lines.length > 0 && <ul class="ch-changes">{lines.map((x, i) => <li key={i} data-op={x.op}>{x.text}</li>)}</ul>}<Marks l={lines.flatMap((x) => x.said ?? [])} />{children}</article>;
