// Partners may type any category. These are suggestions, plus how HCM's project types map to them.
export const CATEGORIES = [
  "Bednet distribution", "Seasonal malaria chemoprevention", "Polio", "Measles-rubella", "Vitamin A", "Deworming",
  "Mass drug administration", "Nutrition screening", "Cholera vaccination", "HPV vaccination", "Other",
];
const HCM_TYPES = [[/bednet|llin|itn/i, "Bednet distribution"], [/^mr-dn$|smc/i, "Seasonal malaria chemoprevention"], [/polio/i, "Polio"], [/azt|azithro|mda/i, "Mass drug administration"]];
export const categoryFromHcm = (type) => HCM_TYPES.find(([re]) => re.test(type || ""))?.[1] || type || "Other";
/** The other way round, for a draft. Only categories that HCM has a project type for. */
const HCM_TYPE_OF = { "bednet distribution": "Bednet", "seasonal malaria chemoprevention": "MR-DN", polio: "POLIO", "mass drug administration": "AZT" };
export const hcmTypeOf = (category) => (Object.hasOwn(HCM_TYPE_OF, category.toLowerCase()) ? HCM_TYPE_OF[category.toLowerCase()] : null);

/**
 * Pairs worth planning together. A starting point for discussion, not clinical guidance: teams
 * confirm or change every suggestion. The first group follows the Tanzania example in the brief
 * (measles-rubella, mass drug administration and vitamin A delivered together).
 */
const COMBINABLE = [
  { set: ["Measles-rubella", "Mass drug administration", "Vitamin A", "Deworming", "Nutrition screening"], why: "both can be offered at the same visit or post" },
  { set: ["Polio", "Vitamin A", "Deworming", "Nutrition screening"], why: "both reach young children house to house" },
  { set: ["Bednet distribution", "Seasonal malaria chemoprevention"], why: "both visit households for the malaria programme" },
  { set: ["Bednet distribution", "Seasonal malaria chemoprevention", "Nutrition screening"], why: "both visit households" },
];
export const combineReason = (a, b) => (a === b ? null : COMBINABLE.find(({ set }) => set.includes(a) && set.includes(b))?.why || null);
