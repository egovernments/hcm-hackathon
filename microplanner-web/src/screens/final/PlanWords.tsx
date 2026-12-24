// The plan as sentences, to read out or to copy into a message.

import { useState } from "react";
import type { planInWords } from "../../lib/planInWords";

const COPIED_MS = 2000;

export function PlanWords({ words }: { words: ReturnType<typeof planInWords> }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(
      [
        words.intro,
        "",
        ...words.sites.flatMap((s) => [s.heading, ...s.lines.map((l) => `- ${l}`), ""]),
        "Things to watch:",
        ...words.watch.map((w) => `- ${w}`),
      ].join("\n"),
    );
    setCopied(true);
    setTimeout(() => setCopied(false), COPIED_MS);
  };
  return (
    <div className="c pad">
      <div className="row">
        <p className="grow lead flush">{words.intro}</p>
        <button className="s" onClick={() => void copy()}>
          {copied ? "Copied ✓" : "Copy text"}
        </button>
      </div>
      {words.sites.map((s) => (
        <div key={s.heading} className="divided gap-above">
          <h3>{s.heading}</h3>
          <ul className="list">
            {s.lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </div>
      ))}
      <div className="divided gap-above">
        <h3>Things to watch</h3>
        {words.watch.length ? (
          <ul className="list">
            {words.watch.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        ) : (
          <p className="muted flush">Nothing stands out.</p>
        )}
      </div>
    </div>
  );
}
