// The one-sentence summary for a section that has `sentence` (see source/anomalies.mjs). Nothing here needs Node, so a page can import it.
const n = (x) => Number(x).toLocaleString("en-GB"), share = (a, b) => { const p = (100 * a) / b; return p > 0 && p < 0.1 ? "under 0.1%" : `${p.toFixed(1).replace(/\.0$/, "")}%`; };
/** s: section.sentence. row: the one row answered to the section's own query { value, values }. reasonRows: the rows answered to s.reasonQuery, if it has one. */
export function anomalySentence(s, row, reasonRows = []) {
  const found = row?.value ?? 0, checked = row?.values?.[s.checked] ?? 0;
  if (!checked) return `No ${s.unit} to check here.`;
  if (!found) return `None of ${n(checked)} ${s.unit} is worth checking.`;
  const by = new Map(), add = (word, k) => word && k && by.set(word, (by.get(word) ?? 0) + k);
  if (s.reasonMeasures) for (const [k, word] of Object.entries(s.reasonMeasures)) add(word, row.values?.[k]); else for (const r of reasonRows) add(s.reasons[r.group], r.value);
  const [top, next] = [...by].sort((a, b) => b[1] - a[1]), start = `${n(found)} of ${n(checked)} ${s.unit} (${share(found, checked)}) ${found === 1 ? "is" : "are"} worth checking`;
  if (!top) return `${start}.`;
  if (by.size === 1) return found === 1 ? `${start}: ${top[0]}.` : `${start}; all were ${top[0]}.`;
  if (next[1] === top[1]) return `${start}, for more than one reason.`;
  return top[1] > found / 2 ? `${start}; most were ${top[0]}.` : `${start}; the most common reason was ${top[0]}.`;
}
