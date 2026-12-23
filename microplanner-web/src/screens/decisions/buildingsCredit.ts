import { createContext } from "react";

/** Which buildings the plan is checked with, "Google Open Buildings (2025)". Null: the check is off. */
export const BuildingsCredit = createContext<string | null>(null);
