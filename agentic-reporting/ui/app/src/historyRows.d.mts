export type Entry = { at: string; what: string; plain: string; version: number | null; by: { name: string | null; line: string }; people?: number; simulated?: boolean };
export type Version = { n: number; at: string; note: string; spec?: any };
export type Row = { key: string; at: string; who: string; plain: string; note: string; version: Version | null };
export function historyRows(entries: Entry[], versions: Version[]): Row[];
