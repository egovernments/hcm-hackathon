// The made-up calendar service on an address of its own, for the demo and the tests.
import { createServer } from 'node:http';
import { createCalendar } from './calendar.js';

export async function startCalendar(today) {
  const calendar = createCalendar(today);
  const server = createServer(async (req, res) => {
    let text = '';
    for await (const part of req) text += part;
    const body = calendar.answer(req.url, text ? JSON.parse(text) : undefined);
    res.writeHead(body ? 200 : 404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body ?? {}));
  });
  await new Promise((done) => { server.listen(0, '127.0.0.1', done); });
  return { ...calendar, url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } };
}
// Clicks on the website and questions to the chat are kept here, not in the calendar.
export function addUse(store, { website, questions }) {
  store.transaction(() => {
    for (const w of website) store.run('INSERT INTO usage_website (day, name, part, value, n) VALUES (?,?,?,?,?)', w.day, w.name, w.part, w.value, w.n);
    questions.forEach((q, i) => store.run('INSERT INTO question (id, talk, at, mode, words, outcome, topic, place, useful) VALUES (?,?,?,?,?,?,?,?,?)', `sample-${i}`, `sample-${i}`, q.at, 'simple', q.words, q.outcome, q.topic, q.place, q.useful));
  });
}
