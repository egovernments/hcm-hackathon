/** @jsxImportSource preact */
/* Somebody saved this report after the changes here began, or nobody can say whether they did: the person decides, and nothing is saved over in silence. */
import { useState } from "preact/hooks";

export function Newer({ id, unknown, onTop, own, close, busy }: { id: string; /** The work doesn't say where it began. */ unknown: boolean; onTop: () => void; own: () => void; close: () => void; busy: boolean }) {
  return <div class="dg-alert su-newer" data-kind="error" role="alert"><strong>{unknown ? "The saved report may be newer than your changes" : "This report was saved again after your changes began"}</strong>
    <p>Nothing is saved yet. If you save yours on top, it becomes the current version. The one before stays under History.</p>
    <div class="su-choose"><button class="dg-btn dg-btn-secondary" disabled={busy} onClick={onTop}>Save on Top</button><button class="dg-btn dg-btn-secondary" disabled={busy} onClick={own}>Save as a New Report</button><a class="dg-link" href={`r/${encodeURIComponent(id)}`} target="_blank" rel="noreferrer">See the Saved Report</a><button class="dg-link" disabled={busy} onClick={close}>Not Now</button></div></div>;
}

type Kept = { id: string; version: number };
/** What the next saving goes over: undefined as usual, a version to go on top of, null for a report of its own. */
export function useNewer(newest: (id: string) => Promise<Kept | null>) {
  const [again, setAgain] = useState<{ run: () => unknown } | null>(null), [over] = useState<{ now: Kept | null | undefined }>(() => ({ now: undefined }));
  return { again, over, ask: (run: () => unknown) => setAgain({ run }), close: () => setAgain(null),
    own: () => { over.now = null; setAgain(null); return again?.run(); },
    onTop: async (id: string) => { const n = await newest(id); if (!n) throw new Error("The saved report can't be opened now. Nothing was saved."); over.now = { id: n.id, version: n.version }; setAgain(null); return again?.run(); } };
}
