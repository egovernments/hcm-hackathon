/* What an empty page offers: the parts most reports begin with, each with a picture, and a way to take one from another report. */
import { PALETTE, type Kind } from "../change";
import { Picture } from "./pictures";

const FIRST: Kind[] = ["number", "ranking", "trend", "bands"];
export const Starts = ({ add, borrow }: { add: (k: Kind) => void; borrow: () => void }) => <div className="blank starts" onClick={(e) => e.stopPropagation()}>
  <h2>What should this report show first?</h2><p>It starts with figures for your area. You can change everything afterwards.</p>
  <ul>{FIRST.map((k) => { const p = PALETTE.find((x) => x.kind === k)!; return <li key={k}><button onClick={() => add(k)}><Picture kind={k} /><span><b>{p.label}</b><small>{p.plain}</small></span></button></li>; })}</ul>
  <button className="link" onClick={borrow}>Or borrow a part from another report</button>
</div>;
