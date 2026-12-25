import { signal } from "@preact/signals";
/** Why the person's own work can't be kept or read just now. "signin": the sign-in ended. "other": someone else signed in. */
export const trouble = signal<"" | "signin" | "lost" | "big" | "other" | "unread">("");
