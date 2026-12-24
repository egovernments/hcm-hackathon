/* The words of the Reports page that are new since the redesign, in both languages. The names of reports come from the catalogue. */
import { lang } from "./guide/store.ts";
import { low } from "./lib";
import { cycleWords } from "./cardWords.ts";
const en = {
  ...cycleWords.en,
  search: "Search reports", none: (q: string) => `No report has "${q}" in its name or its parts.`, found: (n: number) => `${n} ${n === 1 ? "report" : "reports"} found`, clear: "Clear the search",
  open: "Open the report", read: "Read the report", change: "Change it", empty: "Start from an empty page", write: "Write a document", h1: "Reports", upTo: "Data up to", yours: "Yours", team: "Yours and your team's", ready: "Ready-made", all: "All ready-made reports", waiting: "Waiting for your approval",
  reached: (v: string) => `${v} of the target was reached.`, reachedBy: (x: string, v: string) => `${x} reached ${v} of its target.`, lowest: (x: string, v: string) => `${x} was lowest, at ${v}.`, highest: (x: string, v: string) => `${x} was highest, at ${v}.`, fewest: (x: string, v: string) => `${x} had the fewest, ${v}.`, silent: (n: number) => `No records from ${n} more.`, most: (x: string, v: string) => `${x} had the most, ${v}.`, often: (x: string, v: string) => `Most often: ${low(x)}, ${v}.`, one: (l: string, v: string) => `${l}: ${v}.`,
  target: "Target", lowOf: (m: string, n: number, all: number, what: string) => `${m}, by ${what}: ${n} lowest of ${all}`, topOf: (m: string, n: number, all: number, what: string) => `${m}, by ${what}: ${n} highest of ${all}`, by: (m: string, what: string) => `${m}, by ${what}`, daily: "Opens on the last 3 days", last3: "Last 3 days: ",
};
const fr: typeof en = {
  ...cycleWords.fr,
  search: "Chercher un rapport", none: (q) => `Aucun rapport n'a « ${q} » dans son nom ou ses parties.`, found: (n) => `${n} ${n < 2 ? "rapport trouvé" : "rapports trouvés"}`, clear: "Effacer la recherche",
  open: "Ouvrir le rapport", read: "Lire le rapport", change: "Le modifier", empty: "Commencer par une page vide", write: "Rédiger un document", h1: "Rapports", upTo: "Données jusqu'au", yours: "Les vôtres", team: "Les vôtres et ceux de votre équipe", ready: "Prêts à l'emploi", all: "Tous les rapports prêts à l'emploi", waiting: "En attente de votre accord",
  reached: (v) => `${v} de l'objectif a été atteint.`, reachedBy: (x, v) => `${x} a atteint ${v} de son objectif.`, lowest: (x, v) => `Le plus bas : ${x}, avec ${v}.`, highest: (x, v) => `Le plus haut : ${x}, avec ${v}.`, fewest: (x, v) => `Le plus petit nombre : ${x}, ${v}.`, silent: (n) => `Aucun enregistrement pour ${n} ${n === 1 ? "autre" : "autres"}.`, most: (x, v) => `Le plus grand nombre : ${x}, ${v}.`, often: (x, v) => `Le plus souvent : ${low(x)}, ${v}.`, one: (l, v) => `${l} : ${v}.`,
  target: "Objectif", lowOf: (m, n, all, what) => `${m}, par ${what} : les ${n} plus bas sur ${all}`, topOf: (m, n, all, what) => `${m}, par ${what} : les ${n} plus hauts sur ${all}`, by: (m, what) => `${m}, par ${what}`, daily: "S'ouvre sur les 3 derniers jours", last3: "3 derniers jours : ",
};
export const words = () => (lang.value === "fr" ? fr : en);
