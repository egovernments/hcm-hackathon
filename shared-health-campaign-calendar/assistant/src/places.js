// One key for a district, so that the same place from two sources meets.
const clean = (value) => String(value ?? '')
  .normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// The region is part of the key: two states can each have a district of the same name.
export function placeKey({ country, region, district }) {
  return [country, region, district].map(clean).join('|');
}
