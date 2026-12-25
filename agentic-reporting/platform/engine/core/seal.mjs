// Opaque strings for the pages: cursors, stand-in ids for steps outside someone's area, and the simulated sign-in.
// The same text always gives the same string, and only this engine can read or make one.
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

export function pageKey(file) {
  if (!file) return randomBytes(32);
  try { return readFileSync(file); } catch (e) { if (e.code !== "ENOENT") throw e; }
  const key = randomBytes(32); writeFileSync(file, key, { mode: 0o600, flag: "wx" }); return key;
}
export function makeSeal(key) {
  const sub = (name) => createHmac("sha256", key).update(name).digest(), enc = sub("enc"), mac = sub("mac");
  const ivOf = (kind, text) => createHmac("sha256", mac).update(`${kind}\n${text}`).digest().subarray(0, 16);
  return {
    seal(kind, text) { const iv = ivOf(kind, text), c = createCipheriv("aes-256-ctr", enc, iv); return Buffer.concat([iv, c.update(text, "utf8"), c.final()]).toString("base64url"); },
    /** The text, or null when it isn't one of ours or is of another kind. */
    open(kind, sealed) {
      const b = Buffer.from(String(sealed ?? ""), "base64url"); if (b.length < 17) return null;
      const iv = b.subarray(0, 16), d = createDecipheriv("aes-256-ctr", enc, iv), text = Buffer.concat([d.update(b.subarray(16)), d.final()]).toString("utf8");
      return timingSafeEqual(iv, ivOf(kind, text)) ? text : null;
    },
  };
}
