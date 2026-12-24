import { expect, test } from "vitest";
import { NO_RUNS, pageAt, pageNumbers, refreshRuns, rowsThatFit } from "./pages";

test("rows follow the room, and the row in view stays on the page when the size changes", () => {
  expect(rowsThatFit(468, 52)).toBe(9);
  expect(rowsThatFit(100, 52)).toBe(5);
  expect(rowsThatFit(0, Infinity)).toBe(5);
  expect(pageAt(20, 10, 37)).toEqual({ page: 3, pages: 4, from: 20, to: 30 });
  expect(pageAt(20, 8, 37)).toEqual({ page: 3, pages: 5, from: 16, to: 24 });
  expect(pageAt(30, 10, 37).to).toBe(37);
  expect(pageAt(90, 10, 37).page).toBe(4);
  expect(pageAt(0, 10, 0)).toEqual({ page: 1, pages: 1, from: 0, to: 0 });
  expect(pageNumbers(1, 3)).toEqual([1, 2, 3]);
  expect(pageNumbers(6, 12)).toEqual([1, 0, 5, 6, 7, 0, 12]);
});

test("older runs load when wanted and stay when the newest are asked for again", async () => {
  const run = (n, status = "COMPLETED") => ({ id: `r${n}`, status, createdAt: new Date(n * 60000).toISOString() });
  let all = Array.from({ length: 120 }, (_, index) => run(120 - index));
  all[110] = run(10, "RUNNING");
  const asked = [];
  const ask = async (offset, criteria = {}) => {
    asked.push([offset, criteria]);
    const found = all.filter((item) => (!criteria.status || criteria.status.includes(item.status)) && (!criteria.ids || criteria.ids.includes(item.id)));
    return { rows: found.slice(offset, offset + 50), totalCount: found.length };
  };

  const start = await refreshRuns(ask, NO_RUNS, 0);
  expect([start.runs.length, start.read, start.total]).toEqual([51, 50, 120]);
  expect(start.runs.at(-1).status).toBe("RUNNING");

  const more = await refreshRuns(ask, start, 60);
  expect([more.runs.length, more.read]).toEqual([101, 100]);

  all = [run(121), ...all];
  all[111] = run(10);
  asked.length = 0;
  const polled = await refreshRuns(ask, more, 60);
  expect(asked).toEqual([[0, {}], [0, { ids: ["r10"] }]]);
  expect(polled.runs.length).toBe(102);
  expect(polled.runs[0].id).toBe("r121");
  expect(polled.runs.at(-1).status).toBe("COMPLETED");

  const everything = await refreshRuns(ask, polled, Infinity);
  expect(everything.runs.map((item) => item.id)).toEqual(all.map((item) => item.id));
});
