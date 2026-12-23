/**
 * A campaign's places in words. The service sends each as a key from the country down ("india/karnataka/bangalore"),
 * or as an HCM code when it has no name for it.
 */
import { deepestAreas, titleCase } from "../console/campaignEdit";

const isCode = (key) => !key.includes("/") && /^[A-Z0-9_-]+$/.test(key);

/** One place, from the country down: "India / Karnataka / Bangalore". */
export const placePath = (key) => (isCode(key) ? key : key.split("/").map(titleCase).join(" / "));

/**
 * The places to read, grouped under the one above: [{ parent: "Karnataka", names: ["Bangalore", "Bellary"] }]; a place
 * right under the country has no parent. At most `most` names; `more` is how many are left out. Codes are left out.
 */
export const placesOf = (keys, most = 8) => {
  const named = deepestAreas(keys.filter((k) => k && !isCode(k)));
  const groups = new Map();
  named.slice(0, most).forEach((key) => {
    const parts = key.split("/").map(titleCase);
    const parent = parts.length > 2 ? parts[parts.length - 2] : "";
    groups.set(parent, [...(groups.get(parent) || []), parts[parts.length - 1]]);
  });
  return { groups: [...groups].map(([parent, names]) => ({ parent, names })), more: Math.max(0, named.length - most) };
};
