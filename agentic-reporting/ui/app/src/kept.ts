import { effect, signal } from "@preact/signals";
const load = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem("cr." + k); return v ? JSON.parse(v) : d; } catch { return d; } };
/** A display choice this browser remembers. What people write or ask goes through mine.ts instead. */
export function kept<T>(k: string, d: T) { const s = signal<T>(load(k, d)); effect(() => { try { localStorage.setItem("cr." + k, JSON.stringify(s.value)); } catch { /* private mode */ } }); return s; }
