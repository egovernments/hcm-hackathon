// The currency of the open plan's standard figures, for every amount of money on its pages. Empty: the plan has
// no master data (made before L9), or it is still loading; amounts are then shown without a currency.

import { createContext, useContext } from "react";

export const Currency = createContext<string | null>(null);

export function useCurrency(): string | null {
  return useContext(Currency);
}
