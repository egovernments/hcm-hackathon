// What we assume about the field. All values are guesses until the team corrects them: `low` and `high` are the range, `used` is our best guess.
export const ASSUMPTIONS = {
  distance: { low: 1, used: 4, high: 10, unit: "km", label: "Hub to team, on average" },
  walk: { low: 3, used: 4, high: 5, unit: "km/h", label: "Walking speed" },
  visit: { low: 25, used: 35, high: 45, unit: "min", label: "One visit, with the walk to it" },
  out: { low: 0.02, used: 0.1, high: 0.25, unit: "%", label: "Families who are out" },
  again: { low: 0.1, used: 0.4, high: 0.7, unit: "%", label: "Of those, out again on a second visit" },
  refuse: { low: 0.01, used: 0.04, high: 0.1, unit: "%", label: "Families at home who refuse" },
  short: { low: 0, used: 1, high: 4, unit: "teams", label: "Teams that get too little medicine, of 20" },
  stops: { low: 0, used: 1, high: 3, unit: "teams", label: "Teams that stop going out until somebody asks, of 20" },
  flat: { low: 0, used: 0.1, high: 0.3, unit: "%", label: "Phones that go flat during the day" },
  phone: { low: 0, used: 0.25, high: 0.75, unit: "%", label: "Teams that can phone the hub today" },
  sms: { low: 0.2, used: 0.6, high: 0.9, unit: "%", label: "Teams whose SMS gets through" },
  decide: { low: 2, used: 10, high: 60, unit: "min", label: "Hub decides, once it knows" },
  ready: { low: 10, used: 20, high: 45, unit: "min", label: "Rider gets ready" },
  ride: { low: 10, used: 20, high: 30, unit: "km/h", label: "Rider's speed" },
  spare: { low: 0.6, used: 0.9, high: 1, unit: "%", label: "Hub has medicine to spare on a day" },
  paper: { low: 1, used: 2, high: 3, unit: "days", label: "Paper reaches the hub after" },
  read: { low: 0, used: 1, high: 3, unit: "days", label: "Days until somebody reads the report and acts" },
  yes: { low: 0.6, used: 0.9, high: 1, unit: "%", label: "Evenings on which a person says yes to the engine's plan" },
  word: { low: 0.2, used: 0.5, high: 0.9, unit: "%", label: "The hub hears of a problem anyway and solves it by morning" },
  self: { low: 0, used: 0.5, high: 1, unit: "%", label: "Teams that go back to families by themselves, if they have time left" },
  settle: { low: 0, used: 30, high: 90, unit: "min", label: "Time a worker loses each day in another team" },
};
export const COUNTED = ["short", "stops", "paper", "read"]; // whole numbers only
export const USED = Object.fromEntries(Object.entries(ASSUMPTIONS).map(([k, a]) => [k, a.used]));

// Belepim district, SMC 2026: teams, workers and visits a day in each ward on Friday 3 July, from our made-up data. The first round ends on Monday 6 July.
export const DAYS = 4;
export const WARDS = [
  { name: "Belozu", teams: 4, workers: 20, visits: 256 },
  { name: "Brueboxa", teams: 6, workers: 22, visits: 279 },
  { name: "Mavimorno", teams: 4, workers: 20, visits: 258 },
  { name: "Triavizu", teams: 6, workers: 24, visits: 316 },
];
