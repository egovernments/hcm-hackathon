/** The arithmetic of the pages of My reports, and the loading of the reports behind them. */
import { ACTIVE_STATUSES } from "./reportSpec";

const MIN_ROWS = 5;

/** How many rows fit in the room under the pinned headers. */
export const rowsThatFit = (room, rowHeight) => Math.max(MIN_ROWS, Math.floor(room / rowHeight) || 0);

/** The page that holds the row at index `first`, so that a page of another size still shows that row. */
export const pageAt = (first, size, total) => {
  const pages = Math.max(1, Math.ceil(total / size));
  const page = Math.min(Math.floor(first / size) + 1, pages);
  return { page, pages, from: (page - 1) * size, to: Math.min(page * size, total) };
};

/** The page numbers to offer: the ends and the neighbours, with 0 where some are left out. */
export const pageNumbers = (page, pages) => {
  const near = Array.from({ length: pages }, (_, index) => index + 1).filter((n) => n === 1 || n === pages || Math.abs(n - page) <= 1);
  return near.flatMap((n, index) => (index && n - near[index - 1] > 1 ? [0, n] : [n]));
};

/** Asks for rows from `offset` on until there are `wanted`, or no more. `ask(offset)` gives { rows, totalCount }. */
export const readRows = async (ask, offset, wanted) => {
  const rows = [];
  let total = 0;
  do {
    const answer = await ask(offset + rows.length);
    if (!answer.rows.length) return { rows, total: answer.totalCount };
    rows.push(...answer.rows);
    total = answer.totalCount;
  } while (offset + rows.length < Math.min(wanted, total));
  return { rows, total };
};

export const NO_RUNS = { runs: [], read: 0, total: 0 };

/**
 * The newest runs again, with the older ones read before kept and more read when `wanted` asks for it.
 * `ask(offset, criteria)` gives { rows, totalCount }, newest first.
 */
export const refreshRuns = async (ask, kept, wanted) => {
  const newest = await readRows(ask, 0, 1);
  const known = new Map(kept.runs.map((run) => [run.id, run]));
  // Without one run in common there may be a gap between the two, so the older ones are read again.
  const starting = !newest.rows.some((run) => known.has(run.id));
  if (starting) known.clear();
  const add = (runs) => runs.forEach((run) => known.set(run.id, run));

  let read = Math.max(starting ? 0 : kept.read, newest.rows.length);
  if (read < Math.min(wanted, newest.total)) {
    const older = await readRows(ask, read, wanted);
    add(older.rows);
    read += older.rows.length;
  }
  add(newest.rows);

  const isNew = new Set(newest.rows.map((run) => run.id));
  const unsure = [...known.values()].filter((run) => ACTIVE_STATUSES.includes(run.status) && !isNew.has(run.id)).map((run) => run.id);
  if (starting && newest.total > read) add((await ask(0, { status: ACTIVE_STATUSES })).rows);
  else if (unsure.length) add((await ask(0, { ids: unsure.slice(0, 100) })).rows);

  const runs = [...known.values()].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return { runs, read, total: newest.total };
};
