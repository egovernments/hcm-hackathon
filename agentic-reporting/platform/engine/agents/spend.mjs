// What the real model cost, in one record for all processes (CONTRACT.md 12.26). Without it there are no paid calls.
// Before each call its worst possible price is reserved. A call that never reported back counts at that price.
import { accessSync, constants, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { AgentProblem, noRecord } from "./problem.mjs";

/** For all engines that share the record, tests included. */
export const DAILY_USD = 5;
// US dollars for a million tokens in and out (Claude price list, 10 December 2026). Haiku: requests of up to 100,000 tokens.
export const PRICES = { "claude-haiku-5-5": { in: 0.1, out: 0.5 }, "claude-sonnet-5-6": { in: 2, out: 10 }, "claude-sonnet-5-5": { in: 2, out: 10 } };
const utcDay = () => new Date().toISOString().slice(0, 10);

/** Tokens and dollars, never less than what is billed. Cached input is charged like new input, writing to the cache at 1.25 times. */
export function price(model, u) {
  const p = PRICES[model];
  if (!p) throw noRecord(`The price of ${model} is not known.`);
  return ((u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + 1.25 * (u.cache_creation_input_tokens ?? 0)) * p.in / 1e6 + (u.output_tokens ?? 0) * p.out / 1e6;
}
/** A token is at least one byte, so the number of bytes is always enough. 2,000 more for what the service adds around the schema. */
export const worstPrice = (model, request, maxTokens) => price(model, { input_tokens: Buffer.byteLength(JSON.stringify(request)) + 2000, output_tokens: maxTokens });

const WAIT_MS = 2000, OPEN_TRIES = 5;
/** The waiting time is set before the first statement. Several processes may begin the empty file at the same moment, so
 *  the table is made under a write lock taken at once: a read lock that becomes a write lock fails without waiting. */
function opened(file) {
  for (let n = 1; ; n++) {
    let db;
    try {
      db = new DatabaseSync(file, { timeout: WAIT_MS });
      // Waiting for the disk at every write held the whole engine up, 60 to 150 ms and at times over a second (measured on 23 December 2026).
      // With WAL and NORMAL a killed process still loses nothing; a power cut can lose the calls of the last moments, never the whole record.
      db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL");
      db.exec("BEGIN IMMEDIATE; CREATE TABLE IF NOT EXISTS calls (id TEXT PRIMARY KEY, day TEXT NOT NULL, at TEXT NOT NULL, model TEXT NOT NULL, reserved REAL NOT NULL CHECK (reserved >= 0), paid REAL CHECK (paid >= 0)) STRICT; COMMIT");
      return db;
    } catch (e) {
      db?.close();
      if (n >= OPEN_TRIES || !/locked|busy/i.test(e.message)) throw noRecord(`The record of costs can't be opened (${e.message}).`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50 * n);
    }
  }
}

/** limit: dollars a day for this record. The call desk has a record and a limit of its own (call/lib/mind.mjs). */
export function openSpend(file, { day = utcDay, limit = DAILY_USD } = {}) {
  if (!file || !isAbsolute(file)) throw noRecord("ENGINE_SPEND_FILE must be an absolute path.");
  // The file must be there already: a wrong path would otherwise begin a new, empty record and so a new limit.
  try { accessSync(file, constants.R_OK | constants.W_OK); if (!statSync(file).isFile()) throw new Error("not a file"); }
  catch { throw noRecord("The file in ENGINE_SPEND_FILE can't be read and written. Create it once, empty, then start again."); }
  const db = opened(file);
  const sum = db.prepare("SELECT COALESCE(SUM(COALESCE(paid, reserved)), 0) AS usd FROM calls WHERE day = ?");
  const add = db.prepare("INSERT INTO calls (id, day, at, model, reserved) VALUES (?, ?, ?, ?, ?)");
  const pay = db.prepare("UPDATE calls SET paid = ? WHERE id = ? AND paid IS NULL");
  let open = true;
  const spent = () => sum.get(day()).usd;
  return {
    spent,
    /** Looks and writes under one lock, so two processes can't both take the last dollar. */
    reserve(model, usd) {
      if (!Number.isFinite(usd) || usd < 0) throw noRecord("The price of the call can't be worked out.");
      try {
        db.exec("BEGIN IMMEDIATE");
        const now = spent();
        if (now + usd > limit) throw new AgentProblem("budget", `Today's limit is ${limit} USD, ${now.toFixed(2)} is used, and this call could cost ${usd.toFixed(3)}.`);
        const id = randomUUID();
        add.run(id, day(), new Date().toISOString(), model, usd);
        db.exec("COMMIT");
        return id;
      } catch (e) { if (db.isTransaction) db.exec("ROLLBACK"); throw e instanceof AgentProblem ? e : noRecord(`The record of costs can't be written (${e.message}).`); }
    },
    /** An answer that arrives after the end stays at its reserved price: never too little. */
    settle(id, usd) {
      if (!open || !Number.isFinite(usd) || usd < 0) return;
      try { pay.run(usd, id); } catch (e) { console.error(`agents: a call stays at its reserved price, the record of costs couldn't be written (${e.message})`); }
    },
    close() { open = false; db.close(); },
  };
}
