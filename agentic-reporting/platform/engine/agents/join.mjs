// How the agents of one district keep from sending several messages about one place and hour. They meet only in the log.
const hour = (at) => String(at).slice(0, 13);

/** The other agents' finished findings on this place and campaign hour, oldest first. Only the present run counts. */
export function findingsAbout({ read, run }, { place, at, notBy }) {
  const out = [];
  for (let after = 0; ;) {
    const page = read({ after, type: "agent.answered", place, run, limit: 500 });
    for (const e of page) if (e.data.purpose === "handle" && e.data.kind !== "coordinator" && e.data.agent !== notBy && e.place === place && hour(e.data.about?.at) === hour(at)) out.push(e);
    if (!page.length) return out;
    after = page.at(-1).seq;
  }
}

/** Has the coordinator already joined exactly these? */
export const alreadyJoined = ({ read, run }, { agent, place, ids }) => read({ type: "agent.answered", place, run, latest: true, limit: 200 })
  .some((e) => e.data.agent === agent.id && Array.isArray(e.data.joined) && ids.every((id) => e.data.joined.includes(id)));

/** The facts behind the findings, the latest value of each. Unknown ones stay out, unless they say how many places below have reported. */
export function factsOf(findings) {
  const out = {};
  for (const e of findings) for (const { fact, ...f } of e.data.facts ?? []) if (f.value !== null && (!out[fact] || String(f.as_of ?? "") >= String(out[fact].as_of ?? ""))) out[fact] = f;
  for (const e of findings) for (const { fact, ...f } of e.data.facts ?? []) if (f.value === null && f.below && (!out[fact] || out[fact].value === null)) out[fact] = f;
  return out;
}
