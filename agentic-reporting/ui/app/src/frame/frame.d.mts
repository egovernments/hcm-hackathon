type At = { at?: string; lang?: string; dashboards?: boolean; base?: string };
export const MARK: string;
export const NAME: Record<string, string>;
export function tabsOf(o?: { lang?: string; dashboards?: boolean }): { key: string; label: string; icon: string }[];
export function whoHtml(o: { role: string; short?: string; place?: string; inner?: string }): string;
export function askHtml(attrs?: string, label?: string): string;
export function headerHtml(o: At & { label?: string; who?: string; ask?: string }): string;
export function lowHtml(o: At): string;
