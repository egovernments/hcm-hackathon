type Has = { dimension: string; closed?: true };
export const isClosed: (f: Has | null | undefined) => boolean;
export const hasClosed: (l: Has[] | null | undefined) => boolean;
export const CLOSED: string;
export const closedSays: (l: Has[] | null | undefined, name: (dimension: string) => string) => string;
export const closedAnswer: () => { ok: false; kind: "refused"; code: string; error: string };
