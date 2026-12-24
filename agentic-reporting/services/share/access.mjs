// Who may open a report or template: giving access, changing it and taking it back.
import { newId } from "./db.mjs";
import * as P from "./policy.mjs";
import * as W from "./wording.mjs";
import { text } from "./spec.mjs";

const { Refusal } = P;
export function makeAccess({ db, now, audit, grants, knows, accessOf, open, inGrant, specOf, notify }) {
  const parseGrant = (p, w, right = "view") => {
    if (!["view", "edit"].includes(right)) throw new Refusal(422, "BAD_RIGHT", "A right is view or edit.");
    if (w?.everyone) return { who_kind: "everyone", who: "*", right };
    if (typeof w?.role === "string") return { who_kind: "role", who: w.role, right };
    if (typeof w?.person === "string") return { who_kind: "person", who: P.colleague(p, w.person)?.id ?? w.person, right };
    throw new Refusal(422, "WHO", "Say who: a role, a person, or everyone.");
  };
  // The owner taking access back is remembered, so a schedule or another sender cannot quietly give it again.
  const revoke = (g) => { db.run("DELETE FROM shares WHERE id = ?", g.id); db.run("INSERT OR REPLACE INTO revoked (item_id, who_kind, who, at) VALUES (?, ?, ?, ?)", g.item_id, g.who_kind, g.who, now()); };
  const unrevoke = (id, kind, name) => db.run("DELETE FROM revoked WHERE item_id = ? AND who_kind = ? AND who = ?", id, kind, name);
  const isRevoked = (r, reader) => Boolean(db.get("SELECT 1 FROM revoked WHERE item_id = ? AND ((who_kind = 'person' AND who = ?) OR (who_kind = 'role' AND who = ?) OR who_kind = 'everyone')", r.id, reader.id, reader.role)) && !P.rightOn(reader, r, grants(r.id));
  /**
   * Sending or scheduling lets the people it reaches open the report: view only, never lowering what they have.
   * The caller has already checked the sender's rights (mustReceive). explicit: a person just asked for it, as opposed to a schedule running.
   */
  function giveAccess(p, r, readers, by, { explicit = true, dry = false } = {}) {
    return db.tx(() => {
      const fresh = [], out = [];
      for (const to of readers) {
        if (to.id === p.id || to.outside) continue;
        let right = P.rightOn(to, r, grants(r.id)), isNew = false;
        if (!right && !dry) {
          if (isRevoked(r, to)) {
            if (!explicit) continue;
            if (r.owner !== p.id) throw new Refusal(403, "ACCESS_TAKEN_BACK", `The owner took back access for ${to.label}. Ask them to share it again.`);
          }
          unrevoke(r.id, "person", to.id);
          db.insert("shares", { id: newId("s"), item_id: r.id, channel: "app", who_kind: "person", who: to.id, right: "view", by: p.id, at: now(), note: `Given by ${by === "email" ? "sending an email" : "a schedule"}` });
          right = "view"; isNew = true; fresh.push({ person: to.id });
        }
        if (right) out.push({ id: grants(r.id).find((g) => g.who_kind === "person" && g.who === to.id)?.id ?? null, person: to.id, label: to.label, right, isNew });
      }
      if (fresh.length) audit(p, "report.grant", { item: r, with: fresh, right: "view", because: by });
      return out;
    });
  }
  function putGrant(p, r, g, note, { keepHigher = false, toPartners = false } = {}) {
    const old = db.get("SELECT id, right FROM shares WHERE item_id = ? AND channel = 'app' AND who_kind = ? AND who = ?", r.id, g.who_kind, g.who);
    if (!old && g.who_kind === "person" && !knows(p, P.person(g.who))) { P.mustKnowPeople(p); throw P.nobodyCalled(g.who); }
    P.mustGrant(p, r, g);
    unrevoke(r.id, g.who_kind, g.who);
    if (old && keepHigher && old.right === "edit") return { id: old.id, isNew: false }; // sharing again never takes anything away
    if (old) { db.run("UPDATE shares SET right = ? WHERE id = ?", g.right, old.id); return { id: old.id, isNew: false }; }
    const id = newId("s");
    db.insert("shares", { id, item_id: r.id, channel: "app", who_kind: g.who_kind, who: g.who, right: g.right, by: p.id, at: now(), note: note ?? null });
    notify(p, r, g, note, toPartners);
    return { id, isNew: true };
  }
  function share(p, r, withList, right, note, toPartners = false, typedOk) {
    if (!Array.isArray(withList) || !withList.length || withList.length > 50) throw new Refusal(422, "WHO", "Say who to share with.");
    note = P.mustBeClearNote(text(note, 500, "The note"), toPartners);
    return db.tx(() => {
      P.mustOwn(p, r, grants(r.id));
      if (r.kind === "report") W.mustHaveAsked(p, withList.map((w) => parseGrant(p, w, w.right ?? right)).flatMap((g) => inGrant(g, r.tenant)), specOf(r), { message: note, ok: typedOk });
      const made = withList.map((w) => { const g = parseGrant(p, w, w.right ?? right), x = putGrant(p, r, g, note, { keepHigher: true, toPartners }); if (!x.isNew) notify(p, r, g, note, toPartners); return x; }); // shared again: they get the present version
      audit(p, `${r.kind}.share`, { item: r, with: withList, channel: "app" });
      return made;
    });
  }
  function setAccess(p, kind, id, { level, with: list = [], right, typedOk }) {
    if (!["private", "shared", "everyone"].includes(level)) throw new Refusal(422, "LEVEL", "Access is private, shared or everyone.");
    if (!Array.isArray(list) || list.length > 50) throw new Refusal(422, "WHO", "Say who to share with, as a list of at most 50.");
    if (level === "shared" && !list.length) throw new Refusal(422, "WHO", "Say who to share with.");
    return db.tx(() => {
      const r = open(p, id, kind); P.mustOwn(p, r, grants(id));
      const want = level === "private" ? [] : list.filter((w) => !w.everyone).map((w) => parseGrant(p, w, w.right ?? right));
      if (level === "everyone") want.push(parseGrant(p, { everyone: true }, "view"));
      if (kind === "report") W.mustHaveAsked(p, want.filter((w) => !grants(id).some((g) => g.who_kind === w.who_kind && g.who === w.who)).flatMap((g) => inGrant(g, r.tenant)), specOf(r), { ok: typedOk });
      for (const g of grants(id)) if (!want.some((w) => w.who_kind === g.who_kind && w.who === g.who)) revoke(g);
      for (const g of want) putGrant(p, r, g);
      audit(p, `${kind}.access`, { item: r, level, with: list });
      return accessOf(id, undefined, p);
    });
  }
  function unshare(p, shareId) {
    db.tx(() => {
      const s = db.get("SELECT * FROM shares WHERE id = ?", String(shareId));
      if (!s) throw new Refusal(404, "NOT_FOUND", "This share does not exist.");
      const r = open(p, s.item_id); P.mustOwn(p, r, grants(r.id));
      if (s.channel !== "app") throw new Refusal(422, "ALREADY_SENT", "A message that was sent cannot be taken back.");
      revoke(s);
      audit(p, `${r.kind}.unshare`, { item: r, with: { [s.who_kind]: s.who } });
    });
  }
  return { isRevoked, giveAccess, share, setAccess, unshare };
}
