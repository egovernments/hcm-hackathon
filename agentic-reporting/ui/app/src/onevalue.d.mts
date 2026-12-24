type Formulas = { definitions: Record<string, unknown>; small_counts: { twins: Record<string, string> } };
export function needed<T>(given: T[], has: { has(k: string): boolean }, formulas: Formulas): string[];
export function counted<T>(given: T[], o: { has: { has(k: string): boolean }; label: (k: string) => string; some: (rest: string) => number | null; formulas: Formulas; most?: number }): (T & { added?: boolean })[];
