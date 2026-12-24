import { isDay } from './dates.js';
import { isEmail } from './mail.js';

// Every setting of this part, read once. Names and defaults are listed in .env.example.
const text = (env, name, fallback = '') => (env[name] ?? '').trim() || fallback;

function number(env, name, fallback, min, max) {
  const raw = text(env, name);
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be a whole number from ${min} to ${max}`);
  }
  return value;
}

// "Reach out to us" needs both an address to write to and a mail server. Half of it set is a mistake, so it stops the start.
function readReachOut(env) {
  const to = text(env, 'REACH_OUT_EMAIL');
  const host = text(env, 'MAIL_HOST');
  if (!to && !host) return null;
  if (!isEmail(to)) throw new Error('REACH_OUT_EMAIL must be one email address');
  if (!host) throw new Error('MAIL_HOST is needed when REACH_OUT_EMAIL is set');
  const username = text(env, 'MAIL_USERNAME');
  const from = text(env, 'MAIL_FROM', username);
  if (!isEmail(from)) throw new Error('MAIL_FROM must be one email address');
  return { to, host, from, secure: text(env, 'MAIL_SECURE') !== 'off', username, password: text(env, 'MAIL_PASSWORD'), port: number(env, 'MAIL_PORT', 587, 1, 65535), perDay: number(env, 'REACH_OUT_PER_DAY', 100, 1, 10000) };
}

// A page of the calendar for signed-in people. It asks for a sign-in first when there is none, then opens.
const page = (calendar, path) => (/^https?:\/\//.test(calendar) ? `${calendar.replace(/\/$/, '')}/${path}` : '');

export function readConfig(env = process.env) {
  const timeZone = text(env, 'HCM_TIME_ZONE', 'Asia/Kolkata');
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone });
  } catch {
    throw new Error('HCM_TIME_ZONE is not a known time zone');
  }
  const hcmUrl = text(env, 'HCM_URL').replace(/\/+$/, '');
  return {
    port: number(env, 'PORT', 8080, 0, 65535),
    dbFile: text(env, 'ASSISTANT_DB_FILE', 'data/assistant.db'),
    apiKey: text(env, 'ASSISTANT_API_KEY'),
    allowedOrigins: text(env, 'ASSISTANT_ALLOWED_ORIGINS').split(',').map((o) => o.trim().replace(/\/+$/, '')).filter((o) => /^https?:\/\/[^\s;'"]+$/.test(o)),
    trustProxy: number(env, 'ASSISTANT_PROXIES', 0, 0, 5),
    sample: text(env, 'SAMPLE_DATA') === 'true',
    timeZone,
    fixedToday: isDay(text(env, 'ASSISTANT_TODAY')) ? text(env, 'ASSISTANT_TODAY') : null,
    hcm: {
      enabled: Boolean(hcmUrl),
      url: hcmUrl,
      tenantId: text(env, 'HCM_TENANT_ID'),
      token: text(env, 'HCM_TOKEN'),
      username: text(env, 'HCM_USERNAME'),
      password: text(env, 'HCM_PASSWORD'),
      campaignPath: text(env, 'HCM_CAMPAIGN_SEARCH_PATH', '/project-factory/v1/project-type/search'),
      projectPath: text(env, 'HCM_PROJECT_SEARCH_PATH', '/health-project/v1/_search'),
      namesPath: text(env, 'HCM_NAMES_PATH', '/localization/messages/v1/_search'),
      locale: text(env, 'HCM_LOCALE', 'en_IN'),
      country: text(env, 'HCM_COUNTRY'),
      districtLevels: text(env, 'HCM_DISTRICT_LEVELS', 'DISTRICT,LGA').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean),
      timeoutMs: number(env, 'HCM_TIMEOUT_MS', 20000, 1000, 120000),
    },
    calendar: { url: text(env, 'CALENDAR_SEARCH_URL'), serviceUrl: text(env, 'CALENDAR_SERVICE_URL'), publicUrl: /^https?:\/\//.test(text(env, 'CALENDAR_PUBLIC_URL')) ? text(env, 'CALENDAR_PUBLIC_URL').replace(/\/+$/, '') : '', token: text(env, 'CALENDAR_SEARCH_TOKEN') },
    sync: {
      minutes: number(env, 'SYNC_MINUTES', 15, 1, 1440),
      freshSeconds: number(env, 'CALENDAR_FRESH_SECONDS', 10, 1, 86400),
      daysBack: number(env, 'SYNC_DAYS_BACK', 60, 0, 3650),
      daysAhead: number(env, 'SYNC_DAYS_AHEAD', 365, 1, 3650),
    },
    assistant: {
      claudeKey: text(env, 'ANTHROPIC_API_KEY'),
      claudeModel: text(env, 'CLAUDE_MODEL', 'claude-haiku-5-5'),
      dailyLimit: number(env, 'ASSISTANT_DAILY_LIMIT', 1000, 1, 1000000),
      // Answering without AI starts once this much is spent in a day. Kept low so that a test cannot use up the credits.
      dailyCents: number(env, 'ASSISTANT_DAILY_CENTS', 100, 1, 1000000),
      perMinute: number(env, 'ASSISTANT_PER_MINUTE', 60, 1, 1000),
      keepDays: number(env, 'ASSISTANT_KEEP_DAYS', 90, 1, 3650),
      answerMs: number(env, 'ASSISTANT_TIMEOUT_MS', 40000, 5000, 120000),
    },
    usage: { on: text(env, 'USAGE_PAGE') === 'on', key: text(env, 'USAGE_KEY'), reportUrl: /^https:\/\/[^\s;,'"]+$/.test(text(env, 'USAGE_REPORT_URL')) ? text(env, 'USAGE_REPORT_URL') : '', keepDays: number(env, 'USAGE_KEEP_DAYS', 400, 1, 3650) },
    reachOut: readReachOut(env),
    links: { CALENDAR_URL: text(env, 'CALENDAR_URL'), CALENDAR_ADD_URL: text(env, 'CALENDAR_ADD_URL') || page(text(env, 'CALENDAR_URL'), 'my/add'), CALENDAR_MINE_URL: page(text(env, 'CALENDAR_URL'), 'my/campaigns'), HCM_CONSOLE_URL: text(env, 'HCM_CONSOLE_URL') },
  };
}
