// Words for an analysis (POST /fieldwatch/analysis/v1/_search).

import { formatDateTime, formatNumber, formatTime, isoDay, plural } from "./format.js";

/** Whether an analysis is finished, with or without a result. */
export const isOver = (analysis) => ["COMPLETED", "PARTIAL", "FAILED"].includes(analysis?.status);

/** "11:00", with its date when that is another day than `day`. */
const since = (time, day, tz) => (isoDay(time, tz) === isoDay(day, tz) ? formatTime(time, tz) : formatDateTime(time, tz));

/** "95 new records from 2 workers. 1 new flag, and 1 flag with newer numbers." */
export function resultText({ found, dataFrom, dataUntil }, tz) {
  if (!found) return "The analysis is finished.";
  const { newRecords, workers, flagsRaised, flagsUpdated } = found;
  const records = newRecords
    ? `${formatNumber(newRecords)} new ${newRecords === 1 ? "record" : "records"} from ${plural(workers, "worker")}`
    : dataFrom ? `No new records since ${since(dataFrom, dataUntil ?? dataFrom, tz)}` : "No records yet";
  const flags = [flagsRaised ? plural(flagsRaised, "new flag") : "No new flags", flagsUpdated > 0 && `${plural(flagsUpdated, "flag")} with newer numbers`];
  return `${records}. ${flags.filter(Boolean).join(", and ")}.`;
}
