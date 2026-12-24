// A draft: a report of one's own that nobody got and nothing sends. Only that can be deleted here; anything others can open or that is planned stays.
/** Why this report can't be deleted, in words for its owner. Null: it is only a draft. `sends`: the plans that send it. */
export function notADraft(r, sends) {
  const its = sends.filter((s) => s.reportId === r?.id);
  if (!r || r.right !== "own") return "Only the person who made a report can delete it.";
  if (its.some((s) => s.active)) return "This report is being sent. Switch it off first.";
  if (its.some((s) => s.last) || r.sent?.people) return "This report has been sent. It stays for the people who got it.";
  return (r.access?.level ?? "private") !== "private" || r.access?.with?.length ? "This report is shared. It stays for the people who can open it." : null;
}
