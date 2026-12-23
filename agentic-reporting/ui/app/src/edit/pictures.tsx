/* A small picture of each kind of part: what somebody gets, before there are figures. The shapes are the same for everybody and show no data. */
import type { Kind } from "../change";

const bars = (w: number[]) => w.map((x, i) => <rect key={i} x="6" y={7 + i * 9} width={x} height="5" rx="1" className={i ? "pic-b" : "pic-a"} />);
const lines = (w: number[], y = 9) => w.map((x, i) => <path key={i} d={`M6 ${y + i * 8}h${x}`} className="pic-l" />);
const DRAWN: Record<Kind, React.ReactNode> = {
  number: <><path d="M6 10h20" className="pic-l" /><rect x="6" y="17" width="34" height="14" rx="2" className="pic-a" /><path d="M6 38h26" className="pic-l" /></>,
  ranking: bars([50, 40, 27, 15]),
  trend: <><path d="M6 6v32h52" className="pic-l" /><path d="M10 32l11-11 9 6 11-14 14 5" className="pic-s" /></>,
  bands: <><path d="M6 13h52M6 22h52M6 31h52" className="pic-l" />{[8, 17, 26, 35].map((y, i) => <g key={y}><path d={`M6 ${y}h18`} className="pic-l" /><rect x="42" y={y - 2.5} width="14" height="5" rx="2.5" className={i % 3 ? "pic-b" : "pic-a"} /></g>)}</>,
  map: <><path d="M8 12l14-5 18 5 16-5v26l-16 5-18-5-14 5z" className="pic-l" />{[[20, 22], [33, 17], [44, 28]].map(([x, y], i) => <circle key={x} cx={x} cy={y} r="4" className={i ? "pic-b" : "pic-a"} />)}</>,
  issues: <>{[10, 21, 32].map((y, i) => <g key={y}><circle cx="10" cy={y} r="3.4" className={i ? "pic-b" : "pic-a"} /><path d={`M20 ${y}h${[36, 28, 33][i]}`} className="pic-l" /></g>)}</>,
  note: lines([50, 46, 50, 28]),
  conclusion: <><path d="M6 8v29" className="pic-s" />{[10, 18, 26, 34].map((y, i) => <path key={y} d={`M14 ${y}h${[42, 38, 42, 22][i]}`} className="pic-l" />)}</>,
};
export const Picture = ({ kind }: { kind: Kind }) => <svg className="pic" viewBox="0 0 64 44" fill="none" aria-hidden="true" focusable="false">{DRAWN[kind]}</svg>;
