// What the data is called on every page. Real data must never appear under "Made-up data", so without a name of its own the app only runs on our demo pack.
//   DATA_LABEL   such as "Hackathon data". Not needed for the made-up demo data.
import { firstBook } from "./settings.mjs";
export function dataLabel({ pack, url, catalogue }) {
  const given = process.env.DATA_LABEL?.trim(); if (given) return given;
  const cat = firstBook(catalogue); // it says whose data this is; without it nobody can tell, so the app stops there
  const ours = pack === "campaign" && url.replace(/\/$/, "") === (process.env.MADE_UP_DATA_URL ?? "http://127.0.0.1:8535") && (!cat.data || cat.data === "demo");
  if (ours) return "Made-up data";
  console.error(`This is not the made-up demo data (${cat.data ?? pack} at ${url}). Set DATA_LABEL to what it should be called, then start again.`); process.exit(1);
}
