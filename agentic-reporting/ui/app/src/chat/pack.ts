/* The list of numbers and places v1's charts need, read once, when chat first opens. */
import { signal } from "@preact/signals";
import { loadPack } from "../lib";
import type { Pack } from "../types";
export const pack = signal<Pack | null>(null);
let going = false;
export const needPack = () => { if (pack.value || going) return; going = true; loadPack().then((p) => { pack.value = p; }).catch(() => setTimeout(needPack, 5000)).finally(() => { going = false; }); };
