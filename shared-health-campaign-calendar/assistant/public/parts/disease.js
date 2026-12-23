// The disease groups of the calendar website, with its colours and icons, so that a campaign looks the same in both.
export const GROUPS = {
  polio: { name: 'Polio', colour: '#1d6fb8', tint: '#e6f0fa', icon: 'M12 3.200c3.400 4.300 5.600 7.400 5.600 10.300a5.600 5.600 0 0 1-11.200 0C6.400 10.600 8.600 7.500 12 3.200ZM9.400 14.200a2.700 2.700 0 0 0 2.400 2.600' },
  measles: { name: 'Measles', colour: '#b4237a', tint: '#fbe9f3', icon: 'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0ZM12 2.800v2.400M12 18.800v2.400M2.800 12h2.400M18.800 12h2.400M5.500 5.500l1.700 1.700M16.800 16.800l1.700 1.700M5.500 18.500l1.700-1.700M16.800 7.200l1.700-1.700M10.600 10.800v.01M13.600 13.200v.01' },
  malaria: { name: 'Malaria', colour: '#0f7b5f', tint: '#e3f4ee', icon: 'M13.800 13.500c0 2.760-.8 5-1.800 5s-1.800-2.240-1.800-5 .8-5 1.800-5 1.800 2.240 1.800 5ZM13.600 7a1.600 1.600 0 1 1-3.200 0 1.600 1.600 0 0 1 3.200 0ZM11.300 5.600 9.400 2.800M12.700 5.600l1.900-2.800M10.400 11.500c-2.500-2.200-5.600-2.600-6.900-1.400 1.600 1.700 4.400 2.300 6.900 1.400ZM13.600 11.500c2.500-2.200 5.600-2.600 6.900-1.400-1.600 1.700-4.400 2.300-6.900 1.400ZM10.600 15.500 7 19.500M13.400 15.500l3.600 4' },
  ntd: { name: 'NTDs', colour: '#6b46a8', tint: '#f0ebf8', icon: 'M4 16.500c2.200 0 2.200-4.200 4.400-4.200s2.200 4.200 4.400 4.200 2.200-4.200 4.400-4.200c1.500 0 2.300 1.600 2.800 3M5 9.500c1.700-1.800 3.700-1.800 5.200 0' },
  vita: { name: 'Vitamin A', colour: '#9a5200', tint: '#fcf0e1', icon: 'M7.580 20.110 20.350 9.400A3.400 3.400 0 0 0 16.420 3.890L3.650 14.600A3.400 3.400 0 0 0 7.580 20.110ZM9.400 9.200l5.200 5.600' },
  other: { name: 'Other', colour: '#4b5154', tint: '#eef0f1', icon: 'M8 4h8a4 4 0 0 1 4 4v8a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4V8a4 4 0 0 1 4-4ZM12 8v8M8 12h8' },
};
// The website's own rules, in its order: "Vitamin A and deworming" is a vitamin A campaign.
const WORDS = [
  ['malaria', /\bmr-dn\b|seasonal malaria/],
  ['polio', /polio|\b[nb]?opv\d?\b|\bipv\b/],
  ['measles', /measles|rubella|\bmr\b|\bmmr\b|\bmcv\d?\b/],
  ['vita', /vitamin[\s-]*a|\bvit\s*a\b|\bvas\b/],
  ['malaria', /malaria|\bsmc\b|\bitn\b|\bllin|bed\s*-?nets?|\birs\b|indoor residual|\br21\b|rts,?s/],
  ['ntd', /\bntds?\b|deworm|albendazole|mebendazole|ivermectin|praziquantel|azithromycin|trachoma|schisto|lymphatic|\blf\b|oncho|filaria/],
];
const find = (text) => WORDS.find(([, rule]) => rule.test(String(text ?? '').toLowerCase().replaceAll('_', ' ')))?.[0];
// The type decides. The name helps only when the type says nothing.
export const diseaseOf = (c) => find(c?.type) ?? find(c?.name) ?? 'other';
