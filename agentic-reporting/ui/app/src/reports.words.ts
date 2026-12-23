/* The words of the Reports page that are new since the redesign, in both languages. The names of reports come from the catalogue. */
import { lang } from "./guide/store.ts";
import { low } from "./lib";
const en = {
  search: "Search reports", none: (q: string) => `No report has "${q}" in its name or its parts.`, found: (n: number) => `${n} ${n === 1 ? "report" : "reports"} found`, clear: "Clear the search",
  open: "Open the report", read: "Read the report", change: "Change it", empty: "Start from an empty page", write: "Write a document", none_: "No records", map: "Areas are drawn around each place's records. They are not official borders.", h1: "Reports", upTo: "Data up to", yours: "Yours", team: "Yours and your team's", ready: "Ready-made", all: "All ready-made reports", waiting: "Waiting for your approval",
  reached: (v: string) => `${v} of the target was reached.`, lowest: (x: string, v: string) => `${x} was lowest, at ${v}.`, most: (x: string, v: string) => `${x} had the most, ${v}.`, often: (x: string, v: string) => `Most often: ${low(x)}, ${v}.`, one: (l: string, v: string) => `${l}: ${v}.`, of: (a: string, b: string) => `${a} of ${b}`,
  target: "Target", lowOf: (m: string, n: number, all: number, what: string) => `${m}, by ${what}: ${n} lowest of ${all}`, topOf: (m: string, n: number, all: number, what: string) => `${m}, by ${what}: ${n} highest of ${all}`, by: (m: string, what: string) => `${m}, by ${what}`, daily: "Opens on the last 3 days", last3: "Last 3 days: ",
};
const fr: typeof en = {
  search: "Chercher un rapport", none: (q) => `Aucun rapport n'a « ${q} » dans son nom ou ses parties.`, found: (n) => `${n} ${n < 2 ? "rapport trouvé" : "rapports trouvés"}`, clear: "Effacer la recherche",
  open: "Ouvrir le rapport", read: "Lire le rapport", change: "Le modifier", empty: "Commencer par une page vide", write: "Rédiger un document", none_: "Rien reçu", map: "Les zones sont dessinées autour des données de chaque lieu. Ce ne sont pas des limites officielles.", h1: "Rapports", upTo: "Données jusqu'au", yours: "Les vôtres", team: "Les vôtres et ceux de votre équipe", ready: "Prêts à l'emploi", all: "Tous les rapports prêts à l'emploi", waiting: "En attente de votre accord",
  reached: (v) => `${v} de l'objectif a été atteint.`, lowest: (x, v) => `Le plus bas : ${x}, avec ${v}.`, most: (x, v) => `Le plus grand nombre : ${x}, ${v}.`, often: (x, v) => `Le plus souvent : ${low(x)}, ${v}.`, one: (l, v) => `${l} : ${v}.`, of: (a, b) => `${a} sur ${b}`,
  target: "Objectif", lowOf: (m, n, all, what) => `${m}, par ${what} : les ${n} plus bas sur ${all}`, topOf: (m, n, all, what) => `${m}, par ${what} : les ${n} plus hauts sur ${all}`, by: (m, what) => `${m}, par ${what}`, daily: "S'ouvre sur les 3 derniers jours", last3: "3 derniers jours : ",
};
export const words = () => (lang.value === "fr" ? fr : en);
