import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { up } from './helpers.js';

const a = await up(null);
after(() => a.stop());
const text = async (q, extra) => (await a.ask(q, extra)).answer;

test('without AI the team’s own questions are answered from the calendar', async () => {
  for (const [q, want] of [
    ['How many campaigns are running this month everywhere?', /^1 campaign in the whole calendar from 1 December 2026 to 31 December 2026/],
    ['How many polio campaigns are there?', /^2 Polio campaigns/],
    ['Any campaigns in Mozambique?', /^1 campaign in Mozambique/],
    ['Any clashes in Kanam?', /^1 overlap in Kanam/],
    ['Can we run 15 to 19 January 2027 in Kanam?', /overlaps with 2 campaigns/],
    ['When is Kanam free for 5 days?', /^Kanam, Plateau, Nigeria has 2 free stretches of 5 days or more/],
    ['What changed this week?', /^No changes in the whole calendar/],
    ['Any vitamin a campaign in Wase?', /^No Vitamin A campaigns in Wase, Plateau, Nigeria\. 1 campaign elsewhere in Plateau, Nigeria\./],
    ['How do I add a campaign?', /Sign in with Google/],
  ]) assert.match((await text(q)).text, want, q);
});
test('asks where, then answers the first question', async () => {
  const first = await text('Any clashes?');
  assert.equal(first.text, 'Where?');
  assert.ok(first.choices.includes('Everywhere'));
  assert.match((await text('Kanam', { talkId: first.talkId })).text, /^1 overlap in Kanam/);
});
test('districts with no campaign, and overlaps that are over, are not answered with a list of campaigns', async () => {
  const free = await text('Which districts in Plateau have no campaign in January 2027?');
  assert.match(free.text, /^\d+ of \d+ districts? (is|are) free in Plateau/);
  assert.ok(free.views[0].places);
  const over = await text('Which overlaps are over everywhere?');
  assert.doesNotMatch(over.text, /from today on/);
});
test('here means the place that is open', async () => {
  assert.match((await text('What is running or coming here?', { page: { place: 'Toro' } })).text, /Toro/);
});
test('here, on the page of a place without campaigns, is never answered for the whole calendar', async () => {
  const page = { place: 'Chad' };
  const r = await text('What is happening here in January 2027?', { page });
  assert.equal(r.text, 'No campaign in this calendar is in Chad yet.');
  assert.match((await text('What is happening in Kanam in January 2027?', { page })).text, /Kanam/);
});
test('an unknown question says so', async () => {
  const r = await text('blue bananas');
  assert.match(r.text, /could not read/);
});
test('other calls', async () => {
  assert.equal((await (await fetch(`${a.base}/health`)).json()).status, 'UP');
  const s = await (await fetch(`${a.base}/suggestions`)).json();
  assert.ok(s.words.includes('Kanam') && s.questions.length === 5);
  const at = async (place) => (await (await fetch(`${a.base}/suggestions?place=${encodeURIComponent(place)}`)).json()).questions;
  assert.ok((await at('nigeria')).includes('What is running in Nigeria this month?'));
  assert.deepEqual(await at('Chad'), ['What is running in Chad this month?', 'How do I add a campaign?', 'What changed this week?']);
  for (const odd of ['<b>x</b>', 'x'.repeat(61), '']) assert.deepEqual(await at(odd), s.questions);
  assert.equal((await fetch(`${a.base}/calendar.ics?place=Kanam`)).status, 404);
  assert.equal((await a.ask('x'.repeat(601))).status, 400);
  assert.equal((await fetch(`${a.base}/nowhere`)).status, 404);
});
