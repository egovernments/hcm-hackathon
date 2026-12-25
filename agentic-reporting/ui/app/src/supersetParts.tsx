/* The way in to src/superset/, which has its own owner. It loads only when a report really came from Superset. */
import { lazy, Suspense } from "react";
import type { ComponentProps } from "react";
import type { Spec } from "./types";
type S = typeof import("./superset/index");
const load = () => import("./superset/index");
const Line = lazy(() => load().then((m) => ({ default: m.DraftLine }))), Sup = lazy(() => load().then((m) => ({ default: m.Supplied }))), Counted = lazy(() => load().then((m) => ({ default: m.SuppliedCounted }))), Extra = lazy(() => load().then((m) => ({ default: m.ShareExtra })));
const cameFrom = (s: Spec) => !!s.draft || s.sections.some((x) => x.data || x.source);
export const openDraft: S["openDraft"] = async (id) => (await load()).openDraft(id);
export const DraftLine = (p: ComponentProps<S["DraftLine"]>) => cameFrom(p.spec) ? <Suspense fallback={null}><Line {...p} /></Suspense> : null;
export const Supplied = (p: ComponentProps<S["Supplied"]>) => <Suspense fallback={<div className="skeleton" aria-label="Reading the data" />}><Sup {...p} /></Suspense>;
export const SuppliedCounted = (p: ComponentProps<S["SuppliedCounted"]>) => <Suspense fallback={null}><Counted {...p} /></Suspense>;
export const ShareExtra = (p: ComponentProps<S["ShareExtra"]>) => <Suspense fallback={null}><Extra {...p} /></Suspense>;
export const suppliedFile: S["suppliedFile"] = async (spec, format) => cameFrom(spec) ? (await load()).suppliedFile(spec, format) : null;
