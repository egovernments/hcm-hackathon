// Partners may type any category. These are suggestions, plus how HCM's project types map to them.
export const CATEGORIES = [
  "Bednet distribution", "Seasonal malaria chemoprevention", "Polio", "Measles-rubella", "Vitamin A", "Deworming",
  "Mass drug administration", "Nutrition screening", "Cholera vaccination", "HPV vaccination", "Other",
];
const HCM_TYPES = [[/bednet|llin|itn/i, "Bednet distribution"], [/^mr-dn$|smc/i, "Seasonal malaria chemoprevention"], [/polio/i, "Polio"], [/azt|azithro|mda/i, "Mass drug administration"]];
export const categoryFromHcm = (type) => HCM_TYPES.find(([re]) => re.test(type || ""))?.[1] || type || "Other";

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
/** Pairs that need a health expert first, for the same reasons as public/fit.js. They are never offered as "combine". */
const APART = [
  { set: ["Deworming", "Mass drug administration"], why: "Both may contain the same medicine, so people could get it twice" },
  { set: ["Seasonal malaria chemoprevention", "Mass drug administration"], why: "Some of these medicines should not be given together without a health expert's approval" },
  { set: ["Cholera vaccination", "Polio"], why: "Guidance differs on giving these two vaccines at the same time" },
];
export const apartReason = (a, b) => (a === b ? null : APART.find(({ set }) => set.includes(a) && set.includes(b))?.why || null);
export const combineReason = (a, b) => (a === b || apartReason(a, b) ? null : COMBINABLE.find(({ set }) => set.includes(a) && set.includes(b))?.why || null);
