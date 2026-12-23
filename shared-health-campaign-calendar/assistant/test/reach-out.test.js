import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { readConfig } from '../src/config.js';
import { createMailer } from '../src/mail.js';
import { up } from './helpers.js';

const open = [];
after(() => Promise.all(open.map((stop) => stop())));
const MAIL = { REACH_OUT_EMAIL: 'team@example.org', MAIL_HOST: 'localhost', MAIL_FROM: 'calendar@example.org' };
const run = async (mail, env = MAIL) => { const a = await up(null, env, [], mail); open.push(a.stop); return a; };
const post = (a, body) => fetch(`${a.base}/reach-out`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

// Stands in for a mail server. "refuse" is the word it says no to.
async function mailServer(refuse) {
  const heard = [];
  const server = net.createServer((s) => {
    let data = false;
    let rest = '';
    s.on('error', () => {});
    s.write('220 ready\r\n');
    s.on('data', (d) => {
      rest += d;
      const lines = rest.split('\r\n');
      rest = lines.pop();
      for (const line of lines) {
        heard.push(line);
        if (data) { if (line === '.') { data = false; s.write('250 taken\r\n'); } continue; }
        if (refuse && line.startsWith(refuse)) s.write('550 no\r\n');
        else if (line.startsWith('EHLO')) s.write('250-hello\r\n250 AUTH PLAIN\r\n');
        else if (line.startsWith('AUTH')) s.write('235 ok\r\n');
        else if (line === 'DATA') { data = true; s.write('354 go\r\n'); } else s.write('250 ok\r\n');
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  open.push(() => server.close());
  return { heard, port: server.address().port };
}

test('a message reaches the mail server, and a reply goes to the person', async () => {
  const s = await mailServer();
  const a = await run(undefined, { ...MAIL, MAIL_HOST: '127.0.0.1', MAIL_PORT: String(s.port), MAIL_USERNAME: 'calendar', MAIL_PASSWORD: 'secret' });
  const res = await post(a, { message: 'Olá, who runs polio?\r\n.\r\nRCPT TO:<other@example.org>', email: 'asha@example.org' });
  assert.equal(res.status, 204);
  assert.deepEqual(s.heard.filter((l) => /^(MAIL|RCPT)/.test(l)), ['MAIL FROM:<calendar@example.org>', 'RCPT TO:<team@example.org>']);
  assert.ok(s.heard.includes('Reply-To: asha@example.org'));
  assert.equal(Buffer.from(s.heard.find((l) => l.startsWith('AUTH')).slice(11), 'base64').toString(), '\0calendar\0secret');
  const body = s.heard.slice(s.heard.indexOf('') + 1, s.heard.indexOf('.')).join('');
  assert.match(Buffer.from(body, 'base64').toString(), /^Olá, who runs polio\?/);
});

test('when the mail server refuses or is away, the person is told it was not sent', async () => {
  const no = await mailServer('RCPT');
  for (const port of [no.port, 1]) {
    const res = await post(await run(undefined, { ...MAIL, MAIL_HOST: '127.0.0.1', MAIL_PORT: String(port) }), { message: 'Hello', email: 'asha@example.org' });
    assert.equal(res.status, 502);
    assert.equal((await res.json()).error.code, 'NOT_SENT');
  }
});

test('what is refused: nothing written, a wrong address, a second address, too long, too many', async () => {
  const got = [];
  const a = await run(async (m) => { got.push(m); });
  for (const body of [{}, { message: ' ', email: 'asha@example.org' }, { message: 'Hi', email: 'asha' }, { message: 'Hi', email: 'asha@example.org\r\nBcc: b@example.org' }, { message: 'Hi', email: 'a@example.org,b@example.org' }, { message: 'x'.repeat(1501), email: 'asha@example.org' }, { message: ['Hi'], email: 'asha@example.org' }]) assert.equal((await post(a, body)).status, 400);
  assert.equal(got.length, 0);
  for (let i = 0; i < 10; i += 1) assert.equal((await post(a, { message: 'Hi', email: 'asha@example.org' })).status, 204);
  assert.equal((await post(a, { message: 'Hi', email: 'asha@example.org' })).status, 429);
  assert.equal(got.length, 10);
});

test('off without settings; half set or wrong settings stop the start', async () => {
  const shown = async (a) => (await (await fetch(`${a.base}/suggestions`)).json()).reachOut;
  const off = await run(undefined, {});
  assert.equal(await shown(off), null);
  assert.equal((await post(off, { message: 'Hi', email: 'asha@example.org' })).status, 404);
  assert.equal(await shown(await run()), 'on');
  assert.throws(() => readConfig({ REACH_OUT_EMAIL: 'team@example.org' }), /MAIL_HOST/);
  assert.throws(() => readConfig({ ...MAIL, REACH_OUT_EMAIL: 'a@example.org,b@example.org' }), /REACH_OUT_EMAIL/);
  assert.throws(() => readConfig({ ...MAIL, MAIL_FROM: '' }), /MAIL_FROM/);
});

test('without a secure connection nothing is sent to another computer, not even the password', async () => {
  const s = await mailServer();
  const send = createMailer({ host: '127.0.0.2', port: s.port, username: 'calendar', password: 'secret', from: 'calendar@example.org', to: 'team@example.org', timeoutMs: 3000 });
  await assert.rejects(send({ replyTo: 'asha@example.org', subject: 'Hi', text: 'Hi' }));
  assert.ok(!s.heard.some((l) => l.startsWith('AUTH')));
});
