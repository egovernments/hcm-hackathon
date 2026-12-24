// What the flag list shows when it has no flags: a small picture, what is
// missing, and what that means. Drawn here so the page fetches nothing.

/** The areas, all quiet. */
const QuietMap = () => (
  <>
    <path className="paper" d="M40 38 80 26 120 38 160 26V104L120 116 80 104 40 116Z" />
    <path className="edge" d="M80 26V104M120 38V116" />
    <path className="dash" d="M54 92 70 66 98 78 112 56" />
    <g className="dot"><circle cx="54" cy="92" r="4" /><circle cx="70" cy="66" r="4" /><circle cx="98" cy="78" r="4" /></g>
    <circle className="good" cx="146" cy="52" r="20" />
    <path className="tick" d="M137 52l7 7 12-14" />
  </>
);

/** A record sheet with nothing ticked off yet. */
const BlankRecord = () => (
  <>
    <rect className="paper" x="58" y="24" width="84" height="100" rx="6" />
    <rect className="clip" x="82" y="16" width="36" height="16" rx="5" />
    {[52, 76, 100].map((y) => (
      <g key={y}>
        <circle className="edge" cx="76" cy={y} r="6" />
        <rect className="line" x="90" y={y - 3} width={y === 76 ? 28 : 38} height="6" rx="3" />
      </g>
    ))}
  </>
);

/** An empty tray, with the place where a flag would go. */
const EmptyTray = () => (
  <>
    <path className="dash" d="M88 72V22M88 24H122L114 35 122 46H88" />
    <path className="paper" d="M44 84 60 58H76M124 58H140L156 84V114A6 6 0 0 1 150 120H50A6 6 0 0 1 44 114Z" />
    <path className="tray" d="M44 84H78A6 6 0 0 1 84 90 6 6 0 0 0 90 96H110A6 6 0 0 0 116 90 6 6 0 0 1 122 84H156V114A6 6 0 0 1 150 120H50A6 6 0 0 1 44 114Z" />
  </>
);

/** Looked, and nothing fits. */
const NoMatch = () => (
  <>
    {[30, 60, 90].map((y) => (
      <g key={y}>
        <rect className="paper" x="36" y={y} width="112" height="22" rx="4" />
        <rect className="line" x="46" y={y + 8} width="46" height="6" rx="3" />
      </g>
    ))}
    <path className="handle" d="M144 98 164 118" />
    <circle className="lens" cx="126" cy="80" r="26" />
    <path className="cross" d="M118 72l16 16M134 72l-16 16" />
  </>
);

const EMPTY = {
  open: { Picture: QuietMap, title: "No open flags", text: "Nothing in your areas is waiting for a decision." },
  high: { Picture: QuietMap, title: "No high severity flags", text: "No open flag in your areas is marked high." },
  escalated: { Picture: QuietMap, title: "No reported flags", text: "Every flag in your areas was handled in time, or still can be." },
  reported: { Picture: QuietMap, title: "No reported flags", text: "A flag appears here when the field supervisor does not handle it in time." },
  unstarted: { Picture: QuietMap, title: "None waiting for a review", text: "No flag was reported because its review did not start in time." },
  unfinished: { Picture: QuietMap, title: "None left unfinished", text: "No flag was reported because it was not closed in time." },
  closed: { Picture: BlankRecord, title: "No closed flags yet", text: "Flags appear here once they are dealt with and closed." },
  dismissed: { Picture: EmptyTray, title: "No dismissed flags", text: "Flags that needed no action appear here, with the reason." },
  all: { Picture: QuietMap, title: "No flags yet", text: "No flag has been raised in your areas." },
  searched: { Picture: NoMatch, title: "No flags match your search", text: "Check the spelling or use fewer words. To search every status, choose All flags above." },
  filtered: { Picture: NoMatch, title: "No flags match these filters", text: "Try another rule, severity or area, or clear the filters." },
};

export function EmptyFlags({ kind = "filtered" }) {
  const { Picture, title, text } = EMPTY[kind];
  return (
    <div className="fw-empty fw-no-flags">
      <svg width="200" height="140" viewBox="0 0 200 140" aria-hidden="true">
        <ellipse className="ground" cx="100" cy="124" rx="84" ry="9" />
        <Picture />
      </svg>
      <h3>{title}</h3>
      <p>{text}</p>
    </div>
  );
}
