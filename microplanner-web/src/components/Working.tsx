// A long wait said plainly: what is happening, how long it can take, and the seconds so far, so that a build of a
// minute does not look like a page that hangs.

import { useEffect, useState } from "react";

export function Working({ title, detail }: { title: string; detail?: string }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <div className="note working rise" role="status" aria-live="polite">
      <div className="row tight">
        <span className="spin" aria-hidden="true" />
        <strong className="grow">{title}</strong>
        {seconds >= 2 && <span className="muted small">{seconds} s</span>}
      </div>
      {detail && <p className="muted small flush">{detail}</p>}
    </div>
  );
}
