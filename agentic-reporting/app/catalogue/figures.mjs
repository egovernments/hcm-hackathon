// How a share is written, the same everywhere. Nothing here needs Node, so a page can import it. The numbers in it are held against
// ../packs/campaign/formats.json by figures.test.mjs, and the examples in definitions.json are for every program that writes shares in another language.
export const PERCENT = { decimals: 1, limits: [0.7, 0.95, 1] };

/** 0.8519994 → 85.2. Halves go up, away from nothing, and a share under a limit stays under it: 0.6996 → 69.9. Null stays null. */
export function percentValue(share, { decimals, limits } = PERCENT) {
  if (share === null || share === undefined || !Number.isFinite(share)) return null;
  const size = Math.abs(share).toFixed(12), at = 10 ** decimals; // through its digits: 0.8505 × 1000 as a sum of halves would miss the half
  let v = Math.sign(share) * Math.round(Number(`${size}e${decimals + 2}`)) / at;
  for (const l of limits) if (share < l && Number((l - share).toFixed(12)) > 0 && v >= l * 100) v = Math.round((l * 100 - 1 / at) * at) / at;
  return v === 0 ? 0 : v;
}
/** "85.2%", always with its decimal: "90.0%". `none` is what stands there without a figure. */
export const percent = (share, none = "No records") => { const v = percentValue(share); return v === null ? none : `${v.toFixed(PERCENT.decimals)}%`; };
/** The one exception: said aloud in a call, "95.0%" may be "95%". The same value, easier to hear. Never for anything written, and 94.9 stays 94.9. */
export const spokenPercent = (share, none = "No records") => percent(share, none).replace(/\.0+%$/, "%");
