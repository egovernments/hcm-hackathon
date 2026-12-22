import express from 'express';

import { duplicateCheckHandler } from './duplicate/route';
import { healthHandler } from './health';
import { WEB_ROOT } from './paths';
import { hcmClientReason } from './hcm';
import { loadTenantConfig } from '../config';

const app = express();

// Visits carry base64 frames, so the default 100kb body limit is far too small.
app.use(express.json({ limit: '25mb' }));

// Always-on liveness + dependency report. Mounted before the static handler so
// a stray web/api-health file can never shadow it.
app.get('/api/health', healthHandler);

// M5. Answers before the worker starts talking, so it is mounted with the
// rest of the API rather than behind anything that could add latency.
app.post('/api/duplicate/check', duplicateCheckHandler);

// The phone web app.
app.use('/', express.static(WEB_ROOT, { index: 'index.html', maxAge: 0 }));

const port = Number(process.env.PORT ?? 8080);

const server = app.listen(port, '0.0.0.0', () => {
  console.log(`dastak listening on 0.0.0.0:${port}`);
  console.log(`web root: ${WEB_ROOT}`);

  // Report the tenant config at boot so a bad TENANT is obvious immediately
  // rather than at the first visit. Never fatal: /api/health must still serve.
  const tenant = process.env.TENANT ?? 'kb';
  try {
    const config = loadTenantConfig(tenant);
    console.log(
      `tenant config: ${config.tenantId} ` +
        `(${config.products.length} products, ${config.sopScenarios.length} SOP scenarios)`,
    );
  } catch (err) {
    console.error(`tenant config for "${tenant}" failed to load:`, err);
  }

  // Which HCM client this process will use, and why. Never prints a credential
  // — only which variables are absent.
  console.log(`hcm client: ${hcmClientReason()}`);
});

// The sandbox stops containers with SIGTERM. Close cleanly so in-flight
// requests finish instead of being cut off mid-response.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    console.log(`${signal} received, shutting down`);
    server.close(() => process.exit(0));
  });
}
