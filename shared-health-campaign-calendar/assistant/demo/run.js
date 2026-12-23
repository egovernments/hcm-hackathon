// Starts everything on this computer with a made-up calendar: npm run demo
import { ZONE } from './calendar.js';
import { addUse, startCalendar } from './calendar-server.js';
import { today } from '../src/dates.js';
import { start } from '../src/main.js';

const port = process.env.PORT || '8090';
export const calendar = await startCalendar(today(ZONE));
export const app = start({
  USAGE_PAGE: 'on', REACH_OUT_EMAIL: 'calendar-team@example.org', MAIL_HOST: 'localhost', MAIL_FROM: 'calendar@example.org',
  PORT: port, ASSISTANT_DB_FILE: ':memory:', SAMPLE_DATA: 'true', CALENDAR_SERVICE_URL: calendar.url, HCM_TIME_ZONE: ZONE,
  ASSISTANT_ALLOWED_ORIGINS: process.env.ASSISTANT_ALLOWED_ORIGINS, ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY, CLAUDE_MODEL: process.env.CLAUDE_MODEL, ASSISTANT_DAILY_CENTS: process.env.ASSISTANT_DAILY_CENTS,
}, { mail: async () => console.log('A message to the team would be emailed now. The demo sends nothing.') });
addUse(app.store, calendar);
await app.sync.now();
console.log(`Open http://localhost:${port}/assistant/ (all campaigns there are made up)`);
console.log(`Usage page: http://localhost:${port}/usage/`);
