export type AreaPlace = { name: string; group?: string; at?: [number, number]; status?: string; value: string; href: string; label?: string };
export function areasSvg(o: { places: AreaPlace[]; width: number; title: string }): string;
