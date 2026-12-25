/* The settings of one part, beside the PDF: what it shows, as what, for which places and days. The same panel as in the editor; every choice is one step for Undo. */
import { ChangePanel } from "../Inspector";
import type { Section, Spec } from "../types";

export function PartSettings({ part, spec, change, say, done }: { part: Section; spec: Spec; /** `key` is the same for one text being typed, so that it is one step back. */ change: (n: Spec, key?: string) => void; say: (m: string) => void; done: () => void }) {
  return <div className="part-set"><div className="part-set-top"><h2>{part.title}</h2><button type="button" className="btn small" onClick={done}>Done</button></div>
    <ChangePanel key={part.id} section={part} spec={spec} say={say} onSpec={(x) => change({ ...spec, ...x })} onChange={(s, key) => change({ ...spec, sections: spec.sections.map((x) => (x.id === part.id ? s : x)) }, key)} /></div>;
}
