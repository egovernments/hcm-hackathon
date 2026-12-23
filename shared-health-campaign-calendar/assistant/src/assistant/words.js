export const clean = (value) => String(value ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// How many letters differ, given up on once it is more than the limit.
export function distance(a, b, limit = 3) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (Math.min(...next) > limit) return limit + 1;
    row = next;
  }
  return row[b.length];
}
// How a name sounds, roughly: Chibuto, Shibuto and Sibuto are one. The microphone writes names the way it hears them.
export const sound = (text) => clean(text).replace(/tch|ch|sh|x|z/g, 's').replace(/c(?=[eiy])/g, 's').replace(/ck|kh|gh|q|c|g/g, 'k').replace(/ph|v/g, 'f').replace(/th|d/g, 't')
  .replace(/[aeiouyhw ]/g, '').replace(/(.)\1+/g, '$1');
// Also when the end of a longer name was not heard, as in Shibu.
export function soundsLike(name, heard) {
  const [a, b] = [sound(name), sound(heard)];
  if (a.length < 2 || b.length < 2) return false;
  return a === b || (Math.min(clean(name).length, clean(heard).length) >= 5 && a.startsWith(b) && distance(clean(name), clean(heard)) <= 3);
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const longDay = (day) => { const [y, m, d] = day.split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };
export { MONTHS };
