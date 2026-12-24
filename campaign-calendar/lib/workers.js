// Which workers to tell about an HCM campaign, from the campaigns they were assigned to before. Fixed rules, not AI, and every choice has a reason a person can check.
/** Doing one kind of work suggests that someone can do it again for another campaign. It never proves training. */
export const KINDS = { oral: "Giving medicine by mouth", injection: "Giving injections", items: "Handing out items", screening: "Checking children" };

/** A starting point, not clinical guidance. A health expert should check it. */
const KIND_OF = {
  "seasonal malaria chemoprevention": "oral", deworming: "oral", "vitamin a": "oral", "mass drug administration": "oral", polio: "oral", "cholera vaccination": "oral",
  "measles-rubella": "injection", "hpv vaccination": "injection", "bednet distribution": "items", "nutrition screening": "screening",
};
const plain = (type) => type.trim().toLowerCase();
/** "Other" says nothing about the work, so what is chosen for one such campaign must not count for the next. */
export const typeKey = (c) => (plain(c.category) === "other" ? `campaign:${c.id}` : plain(c.category));
const knownKind = (type) => (Object.hasOwn(KIND_OF, plain(type)) ? KIND_OF[plain(type)] : null);
/** `chosen` holds what the AI worked out for types that are not on our list. The list always wins, so adding a type here corrects it. */
export const kindOf = (c, chosen = new Map()) => knownKind(c.category) || chosen.get(typeKey(c)) || null;

export const WITHIN = [50, 100, 200], NEARBY = 100; // km, in a straight line. Roads are longer
const rad = (d) => (d * Math.PI) / 180;
export const kmBetween = (a, b) => {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
};
const placed = (d) => d && Number.isFinite(d.lat) && Number.isFinite(d.lng);

const FITS = ["same", "similar", "supplies", "other", "none"]; // best first
/** Someone who ran the store did not give the medicine, whatever the campaign was. */
const isSupplies = (role) => /warehouse|stock|suppl/i.test(role);
/** How a worker's past work suits a campaign, and the latest assignment that shows it. Work that ends after the campaign starts is not past. */
const fitOf = (worker, campaign, kind, chosen) => {
  const past = worker.work.filter((x) => x.end < campaign.start).sort((a, b) => b.end.localeCompare(a.end)), field = past.filter((x) => !isSupplies(x.role));
  const type = typeKey(campaign), because = {
    same: field.find((x) => typeKey(x) === type), similar: kind && field.find((x) => kindOf(x, chosen) === kind),
    supplies: past.find((x) => isSupplies(x.role)), other: past[0], none: null,
  };
  const fit = FITS.find((f) => because[f]) || "none";
  return { fit, because: because[fit], past: past.length };
};

/**
 * The same type of campaign comes first, then the same kind of work, then people who only know the area.
 * `places` are the calendar's districts. Without a map point there is no distance to show, so districts of the same state come first.
 */
export const findWorkers = (workers, { campaign, kind = kindOf(campaign), chosen, places = [], within = NEARBY }) => {
  const { districts } = campaign, at = new Map(places.map((p) => [p.code, p])), own = districts.map((d) => at.get(d)).filter(Boolean), points = own.filter(placed), states = new Set(own.map((d) => d.state));
  const kmTo = new Map(places.map((p) => [p.code, placed(p) && points.length ? Math.min(...points.map((x) => kmBetween(x, p))) : null]));
  const latest = (w) => w.because?.end || "";
  const sorted = workers.map(({ work, ...w }) => ({ ...w, ...fitOf({ work }, campaign, kind, chosen) }))
    .sort((a, b) => FITS.indexOf(a.fit) - FITS.indexOf(b.fit) || latest(b).localeCompare(latest(a)) || a.name.localeCompare(b.name));
  const here = (w) => districts.includes(w.district), suits = (w) => ["same", "similar"].includes(w.fit);
  const far = (w) => [w.km ?? Infinity, states.has(at.get(w.district)?.state) ? 0 : 1];
  const away = sorted.filter((w) => !here(w) && suits(w)).map((w) => ({ ...w, km: kmTo.get(w.district) ?? null }))
    .sort((a, b) => { const [x, s] = far(a), [y, t] = far(b); return FITS.indexOf(a.fit) - FITS.indexOf(b.fit) || (x === y ? 0 : x - y) || s - t; }); // equal ones keep the latest work first
  const isNear = (w) => w.km !== null && w.km <= within;
  return { match: sorted.filter((w) => here(w) && suits(w)), nearby: away.filter(isNear), further: away.filter((w) => !isNear(w)), others: sorted.filter((w) => here(w) && !suits(w)) };
};
