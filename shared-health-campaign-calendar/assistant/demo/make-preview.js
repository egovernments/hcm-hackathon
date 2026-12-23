// Makes copies of the usage page and the chat that need no server, with the made-up data in them: node demo/make-preview.js FOLDER
// Only for showing them. No key goes in, and the chat answers plain questions without AI.
import { cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { listCampaigns, listChanges, listFlags } from '../src/campaigns.js';

const to = process.argv[2];
if (!to) throw new Error('Say which folder to write to');
process.env.PORT ||= '8096';
delete process.env.ANTHROPIC_API_KEY;
const { app: { store } } = await import('./run.js');
const read = async (path) => (await fetch(`http://localhost:${process.env.PORT}/${path}`)).json();
const overview = await read('usage/v1/overview');
const board = await read('assistant/v1/board');
if (!overview.sample || !board.sample || overview.asks || board.ai) throw new Error('This is only for sample data without a key');

const root = new URL('../', import.meta.url);
const file = (path) => readFileSync(new URL(path, root), 'utf8');
const put = (path, text) => { mkdirSync(dirname(join(to, path)), { recursive: true }); writeFileSync(join(to, path), text); };
const copy = (from, path) => cpSync(new URL(from, root), join(to, path), { recursive: true });

for (const f of readdirSync(new URL('public/usage', root))) copy(`public/usage/${f}`, `usage/${f}`);
// The page works out its numbers itself, with the server's own code, so every filter and search works there too.
put('usage/index.html', file('public/usage/index.html').replace('<script type="module"', '<script type="module" src="in-page-usage.js"></script><script type="module"'));
copy('demo/in-page-usage.js', 'usage/in-page-usage.js');

for (const f of ['board.css', 'board.js', 'campaign-assistant.js', 'how.js', 'icon.svg', 'fonts', 'parts']) copy(`public/${f}`, `assistant/${f}`);
put('assistant/index.html', file('public/index.html').replace('<script type="module"', '<script type="module" src="in-page.js"></script><script type="module"'));
copy('demo/in-page.js', 'assistant/in-page.js');
put('assistant/v1/board', JSON.stringify({ ...board, usage: false }));
put('assistant/v1/suggestions', JSON.stringify(await read('assistant/v1/suggestions')));
put('assistant/data.js', `export const DATA = ${JSON.stringify({ today: board.today, readAt: board.reading.lastRead, campaigns: listCampaigns(store), flags: listFlags(store), changes: listChanges(store, '0000') })};\n`);
// The same answering code as the server, with the files it reads written into it.
const known = { types: JSON.stringify(file('knowledge/types.json')), help: JSON.stringify(file('knowledge/help.md')) };
for (const f of ['dates.js', 'clash.js', 'places.js', 'calendar-service.js', 'usage/overview.js', 'assistant/plan.js', 'assistant/words.js', 'assistant/marks.js', 'assistant/help.js', 'assistant/simple.js', 'assistant/tools.js']) {
  put(`assistant/answers/${f}`, file(`src/${f}`)
    .replace(/^import \{ (readFileSync|createHash) \} from 'node:\w+';\n/gm, '')
    .replace("readFileSync(new URL('../../knowledge/types.json', import.meta.url), 'utf8')", () => known.types)
    .replace("readHelp(readFileSync(file, 'utf8'))", () => `readHelp(${known.help})`));
}

put('assistant/answers/demo/calendar.js', file('demo/calendar.js').replace('../src/dates.js', '../dates.js'));

put('_redirects', '/ /usage/ 302\n');
put('_headers', `/*
  X-Robots-Tag: noindex
  X-Content-Type-Options: nosniff
  Content-Security-Policy: default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:
${['assistant/v1/board', 'assistant/v1/suggestions'].map((p) => `/${p}\n  Content-Type: application/json\n`).join('')}`);
console.log(`written to ${to}`);
process.exit(0);
