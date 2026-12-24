// Words somebody wrote, held against the figures of the report they stand in: the same rules, and the same sentences, as in "More Settings" and its Send window.
import { ClaimsCtx, ClaimSummary, useClaimCheck } from "../claims/ClaimsUi.tsx";
import type { usePack } from "../lib.ts";
import { useApp, useScoped } from "../store.ts";
import type { Spec } from "../types.ts";

type Pack = ReturnType<typeof usePack>;
/** Is there anything to check? A ready-made report's own explanation is not a claim somebody wrote, and then no figure is asked for. */
export const ownWords = (pack: Pack, spec: Spec) => { const given = new Set(pack.reports.flatMap((r) => r.sections.map((s) => s.text))); return spec.sections.some((s) => s.show === "text" && s.block !== "issues" && !!s.text?.trim() && !given.has(s.text)); };
/** Stands above the report from the moment something doesn't match, so it is read before anything is sent. A warning, never a block. */
export function OwnWords({ spec, go }: { spec: Spec; go: (part: string) => void }) {
  const app = useApp(), scoped = useScoped(app, spec), claims = useClaimCheck(spec, scoped?.spec, !!scoped?.pending, go), bad = [...claims.by].find(([, c]) => c.issues.length)?.[0];
  if (claims.failed) return <p className="q">The numbers could not be read just now, so the written text is not checked.</p>;
  if (!claims.open && !claims.loose) return null;
  return <ClaimsCtx.Provider value={claims}><div className="su-unlike"><ClaimSummary />{bad && <button className="dg-btn dg-btn-small" onClick={() => go(bad)}>Show the Text</button>}</div></ClaimsCtx.Provider>;
}
