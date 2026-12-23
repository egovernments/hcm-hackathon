// The chat on a stand-in of the calendar's own service, over HTTP, as it will be joined later: npm run demo:team
import { startTeamCalendar } from './team-calendar.js';
import { start } from '../src/main.js';

const calendar = await startTeamCalendar();
const port = process.env.PORT || '8091';
start({ PORT: port, USAGE_PAGE: 'on', ASSISTANT_DB_FILE: ':memory:', SAMPLE_DATA: 'true', CALENDAR_SEARCH_URL: calendar.url, SYNC_MINUTES: '1', HCM_TIME_ZONE: 'Africa/Dar_es_Salaam', ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY, CLAUDE_MODEL: process.env.CLAUDE_MODEL, ASSISTANT_DAILY_CENTS: process.env.ASSISTANT_DAILY_CENTS });
console.log(`Open http://localhost:${port}/assistant/ (campaigns come from ${calendar.url})`);
