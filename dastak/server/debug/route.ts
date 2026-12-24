/**
 * Wires the HCM check page's routes. Everything under `/api/debug` is 404
 * without the session cookie; only `/hcm-check/login` and `/hcm-check/logout`
 * (outside that prefix) are reachable without one.
 */

import express from 'express';

import { getVisit, recentVisits } from '../db/visits';
import { checkHandler, type CheckDeps } from './check';
import { fieldsHandler, type FieldsDeps } from './fields';
import { liveSearcher, type HcmSearcher } from './hcm-search';
import { rawHandler } from './raw';
import { loginHandler, logoutHandler, requireSession } from './session';

export interface DebugDeps {
  searcher?: () => HcmSearcher | null;
  visits?: CheckDeps['visits'];
  /** One stored visit by id, for the field view. */
  visit?: FieldsDeps['visit'];
}

export function mountDebug(app: express.Express, deps: DebugDeps = {}): void {
  const searcher = deps.searcher ?? liveSearcher;
  const visits = deps.visits ?? recentVisits;
  const visit = deps.visit ?? getVisit;

  app.post('/hcm-check/login', loginHandler);
  app.post('/hcm-check/logout', logoutHandler);
  app.use('/api/debug', requireSession);
  app.get('/api/debug/hcm-check', checkHandler({ searcher, visits }));
  app.get('/api/debug/hcm-raw', rawHandler(searcher));
  app.get('/api/debug/hcm-fields', fieldsHandler({ searcher, visit }));
}
