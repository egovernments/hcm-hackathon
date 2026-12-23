// Only one engine works on a state folder. The lock belongs to the process, so it is gone when the process is, however it ended.
import { DatabaseSync } from "node:sqlite";
export function lock(file) {
  const db = new DatabaseSync(file);
  try { db.exec("PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE;"); } catch (e) { db.close(); throw new Error("Another engine is already running with this state folder.", { cause: e }); }
  return () => db.close();
}
