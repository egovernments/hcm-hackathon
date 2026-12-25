/** One person's own link. In the simulation it says who is reading; a signed-in person's sign-in says that, and nothing else may. */
export const makeLinkFor = ({ link, signIn }) => {
  return function linkFor(item, reader, place, version, { campaign, dates } = {}) {
    if (reader.outside) return null; // they have no way in
    const q = new URLSearchParams();
    if (campaign) q.set("campaign", campaign); // a ready report isn't about one campaign by itself
    if (version) q.set("v", version); // the version that was sent, whatever is saved later
    if (place) q.set("place", place.replaceAll("|", "/"));
    if (dates && reader.role !== "partner") { q.set("from", dates.from); q.set("to", dates.to); } // the days that were sent, also when "the last 3 days" are others by now
    if (signIn.demo && reader.tenant === "demo" && !reader.signedIn) q.set("as", reader.id);
    return `${link(item.id, reader)}${q.size ? `?${q}` : ""}`;
  }
};
