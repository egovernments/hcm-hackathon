import assert from 'node:assert/strict';
import { test } from 'node:test';

import { pgConfigFor } from './pgConfig';

test('ssl parameters are taken out of the URL so pg cannot turn verification back on', () => {
  const config = pgConfigFor('postgres://u:p@db.example:5432/app?sslmode=require&application_name=x');
  assert.equal(config.connectionString, 'postgres://u:p@db.example:5432/app?application_name=x');
  assert.deepEqual(config.ssl, { rejectUnauthorized: false });
});

test('sslmode=disable asks for no TLS at all', () => {
  const config = pgConfigFor('postgres://u:p@db.example/app?sslmode=disable');
  assert.equal(config.ssl, false);
  assert.ok(!config.connectionString.includes('sslmode'));
});

test('a URL with no ssl parameters is passed through untouched', () => {
  const url = 'postgres://u:p@db.example/app';
  assert.deepEqual(pgConfigFor(url), { connectionString: url, ssl: { rejectUnauthorized: false } });
});
