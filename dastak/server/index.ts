import express from 'express';

import { mountDebug, type DebugDeps } from './debug/route';
import { duplicateCheckHandler } from './duplicate/route';
import { evidenceConfigHandler } from './evidence/route';
import { healthHandler } from './health';
import {
  analyseVisitHandler,
  confirmVisitHandler,
  skipVisitHandler,
} from './visit/route';
import { mountSupervisor } from './supervisor/route';
import { voiceConfigHandler, voiceTokenHandler } from './voice/route';
import { WEB_ROOT } from './paths';
import { closeStore, openStore, storeKind } from './db/backend';
import { getHcmClient, hcmClientReason, type HcmClient } from './hcm';
import { errorLogDetail } from './log-detail';
import { loadDotEnv } from './hcm/env';
import { currentTenantId, loadTenantConfig } from '../config';

/** The routes that take a body. Any other path is the caller's own text, so it is not logged. */
const BODY_ROUTES = ['/api/duplicate/check', '/api/visit/analyse', '/api/visit/confirm', '/api/visit/skip'];

/** Express's own handler would log the parse error, which quotes the body. */
function rejectInvalidJson(
  err: unknown,
  req: express.Request,
  res: express.Response,
  next: express.NextFunction,
): void {
  if ((err as { type?: unknown } | null)?.type !== 'entity.parse.failed') return next(err);
  const route = BODY_ROUTES.find((known) => known === req.path) ?? 'other';
  console.error('request rejected: route=%s status=400 code=INVALID_JSON', route);
  res.status(400).json({ error: 'request body is not valid JSON' });
}

/**
 * The whole HTTP surface, as a value.
 *
 * Exported rather than wired inline so `test:hcm` can exercise the real routes
 * — the real handler, the real client, the real tenant config — instead of a
 * second app assembled to look like this one.
 */
export function createApp(options: { debug?: DebugDeps } = {}): express.Express {
  const app = express();

  // Visits carry base64 frames, so the default 100kb body limit is far too small.
  app.use(express.json({ limit: '25mb' }));
  app.use(rejectInvalidJson);

  // Always-on liveness + dependency report. Mounted before the static handler so
  // a stray web/api-health file can never shadow it.
  app.get('/api/health', healthHandler);
  app.get('/api/voice/token', voiceTokenHandler);
  app.get('/api/voice/config', voiceConfigHandler);
  app.get('/api/evidence/config', evidenceConfigHandler);

  // M5. Answers before the worker starts talking, so it is mounted with the
  // rest of the API rather than behind anything that could add latency.
  app.post('/api/duplicate/check', duplicateCheckHandler);

  // The visit itself. `analyse` proposes and writes nothing; `confirm` is the
  // only call that writes to HCM, and only after the worker said "dastak
  // confirm". `skip` is the shortcut for a door with nothing to learn.
  app.post('/api/visit/analyse', analyseVisitHandler);
  app.post('/api/visit/confirm', confirmVisitHandler);
  app.post('/api/visit/skip', skipVisitHandler);

  // The supervisor page and its API, behind SUPERVISOR_PASSCODE. Before the
  // static handler, so a disabled page is a 404 rather than a file.
  mountSupervisor(app);

  // The read-only HCM check page's API, behind CHECK_PASSWORD (404 without it).
  mountDebug(app, options.debug);

  // The phone web app.
  app.use('/', express.static(WEB_ROOT, { index: 'index.html', maxAge: 0 }));

  return app;
}

/** Log in ahead of the first door. Says neither who logged in nor HCM's error text. */
export function mintToken(client: Pick<HcmClient, 'getToken'>): Promise<void> {
  return client
    .getToken()
    .then(() => console.log('hcm token: ready'))
    .catch((err) => console.error('hcm token:', errorLogDetail('login', err)));
}

/** Only when run directly — importing this module must not open a socket. */
if (require.main === module) {
  // The sandbox injects HCM_URL and the credentials; on a laptop they are in
  // dastak/.env. Existing environment always wins, so this is a no-op in
  // deployment.
  const envFile = loadDotEnv();

  const port = Number(process.env.PORT ?? 8080);

  const server = createApp().listen(port, '0.0.0.0', () => {
    console.log(`dastak listening on 0.0.0.0:${port}`);
    console.log(`web root: ${WEB_ROOT}`);
    if (envFile) console.log(`env file: ${envFile}`);

    // Report the tenant config at boot so a bad TENANT is obvious immediately
    // rather than at the first visit. Never fatal: /api/health must still serve.
    const tenant = currentTenantId();
    try {
      const config = loadTenantConfig(tenant);
      console.log(
        `tenant config: ${config.tenantId} ` +
          `(${config.products.length} products, ${config.sopScenarios.length} SOP scenarios)`,
      );
    } catch (err) {
      console.error(`tenant config for "${tenant}" failed to load:`, err);
    }

    // Dastak's own record: create its tables now, not at the first door. The
    // kind only, never the URL. Never fatal: a failed Postgres open is retried
    // at the next visit, and /api/health reports it as teamDb.
    const kind = storeKind();
    void openStore().then((store) => {
      if (store) console.log(`dastak record: ${kind === 'postgres' ? 'team database' : 'SQLite in the container'}, tables ready`);
    });

    // Which HCM client this process will use, and why. Never prints a credential
    // — only which variables are absent.
    const reason = hcmClientReason();
    console.log(`hcm client: ${reason}`);

    // Mint the token now rather than at the first door. A login costs about a
    // second against the sandbox, and the first "dastak" of a shift is exactly
    // where that second is least affordable. Never fatal: /api/health reports
    // a failed login, and the duplicate check fails open regardless.
    if (reason === 'live') {
      void mintToken(getHcmClient());
    }
  });

  // The sandbox stops containers with SIGTERM. Close cleanly so in-flight
  // requests finish instead of being cut off mid-response.
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => {
      console.log(`${signal} received, shutting down`);
      server.close(() => {
        void closeStore().finally(() => process.exit(0));
      });
    });
  }
}
