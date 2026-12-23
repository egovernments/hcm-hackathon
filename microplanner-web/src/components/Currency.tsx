// The standard figures of the open plan, for every amount of money on its pages: their currency, and their note
// ("EXAMPLE figures…"). Empty: the plan has no master data (made before L9), or it is still loading; amounts are
// then shown without a currency.

import { createContext, useContext } from "react";
import type { MasterData } from "../api/types";

export const PlanMasterData = createContext<MasterData | null>(null);

export function useMasterData(): MasterData | null {
  return useContext(PlanMasterData);
}

export function useCurrency(): string | null {
  return useContext(PlanMasterData)?.currency ?? null;
}
