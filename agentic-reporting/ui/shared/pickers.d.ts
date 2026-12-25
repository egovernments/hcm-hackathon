// Types for pickers.js. import "../../shared/pickers.js"
type Day = string | { date: string; /** heading in the list, such as "Cycle 2" */ group?: string; /** after the date, such as "day 3" */ note?: string };
export type RangeChange = { from: string; /** last day, included */ to: string; /** the day after `to`: use this as the data service's `to`, which is not included */ until: string; label: string; days: number; /** days inside the range without work */ idle: number; all: boolean };
export type PlaceChange = { ids: string[]; names: string[]; all: boolean };
export interface DateRangeElement extends HTMLElement { days: Day[]; choices: { label: string; from: string; to: string }[]; value: { from: string; to: string } | null; label: string; words: Record<string, string>; locale: string }
export interface PlacePickerElement extends HTMLElement { places: { id: string; name: string; parent?: string | null; note?: string }[]; value: string[]; label: string; words: Record<string, string>; limit: number }
type Tag<E> = Partial<Omit<E, keyof HTMLElement>> & { ref?: unknown; id?: string; class?: string; className?: string; key?: string | number };
declare module "react" { namespace JSX { interface IntrinsicElements {
  "date-range": Tag<DateRangeElement> & { onrangechange?: (e: CustomEvent<RangeChange>) => void };
  "place-picker": Tag<PlacePickerElement> & { onplacechange?: (e: CustomEvent<PlaceChange>) => void };
} } }
