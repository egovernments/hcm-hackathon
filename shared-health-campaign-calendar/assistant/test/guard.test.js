import test from 'node:test';
import assert from 'node:assert/strict';
import { hidePersonal, isRude } from '../src/assistant/guard.js';

test('rude words are held back, also when disguised', () => {
  for (const s of ['fuck this', 'f*ck this', 'sh1t bot', 'f.u.c.k you', 'fuuuuck', 'fu\u200bck']) assert.equal(isRude(s), true, s);
});
test('health words, places and anger are not rude', () => {
  for (const s of ['HIV campaign for sex workers', 'breast cancer screening', 'HPV vaccine and vagina', 'assessment in Bassa', 'this is ridiculous, where is my campaign', 'Kanam se Wase tak kya chal raha hai', 'any clashes?', '12 to 18 January']) assert.equal(isRude(s), false, s);
});
test('personal details are taken out', () => {
  for (const [s, want] of [
    ['call me on +234 803 123 4567', 'call me on [number]'], ['ph98765' + '43210 polio', 'ph[number] polio'], ['asha@example.org asks', '[email] asks'], ['asha at gmail dot com', '[email]'],
    ['I am Ravi Kumar, polio in Kanam?', 'I am [name], polio in Kanam?'], ['mera naam asha hai', 'mera naam [name]'], ['otp is 482913', 'otp [removed]'], ['aadhaar 1234 5678 9012', 'aadhaar [removed]'], ['my NIN is 12345678901', 'my NIN [removed]'], ['nin12345678901', 'nin [removed]'], // sample numbers, nobody's
  ]) assert.deepEqual(hidePersonal(s), { text: want, removed: true });
});
test('dates, places and campaign numbers stay', () => {
  for (const s of ['2027-01-12 2027-01-18 in Kanam', '12/01/2027 - 18/01/2027', '12-18 January 2027', 'I am in Kanam', 'I am From Wase', 'CMP-2026-12-22-004511', 'how many in 2026 and 2027', 'pin the map on Kanam', 'polio in Ningi from 29 July to 2 August 2027']) assert.deepEqual(hidePersonal(s), { text: s, removed: false });
});
