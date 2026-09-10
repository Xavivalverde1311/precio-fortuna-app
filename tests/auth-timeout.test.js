#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');

const APP_ORIGIN = 'http://localhost:3004';
const ERP_ORIGIN = 'http://localhost:3000';
const INSTANCE = '22222222-2222-4222-8222-222222222222';
const DELEGATION = 'd'.repeat(43);

process.env.APP_ENV = 'test';
process.env.APP_BASE_URL = APP_ORIGIN;
process.env.ERP_BASE_URL = ERP_ORIGIN;
process.env.SERVICE_AUTH_ENABLED = '1';
process.env.SERVICE_CLIENT_SECRET = 'price-test-secret-with-at-least-thirty-two-bytes';
process.env.SERVICE_INSTANCE_ID = INSTANCE;
process.env.AUTH_FETCH_TIMEOUT_MS = '150';

const NativeResponse = global.Response;
let hangIntrospection = false;
global.fetch = async (url, options = {}) => {
  if (String(url) === `${ERP_ORIGIN}/auth/token`) {
    return new NativeResponse(JSON.stringify({ delegation: DELEGATION, expires_at: Date.now() + 60_000 }), {
      status: 200, headers: { 'content-type': 'application/json' },
    });
  }
  if (String(url) === `${ERP_ORIGIN}/auth/introspect` && hangIntrospection) {
    return new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => {
        const error = new Error('aborted');
        error.name = 'AbortError';
        reject(error);
      });
    });
  }
  if (String(url) === `${ERP_ORIGIN}/auth/introspect`) {
    return new NativeResponse(JSON.stringify({
      active: true, area: 'precios', companyIds: [],
      user: { id: 1, username: 'test', displayName: 'Test', role: 'worker' },
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  throw new Error(`unexpected URL ${url}`);
};

const { createSatelliteAuth, loadSatelliteConfig } = require('../lib/satellite-auth');
const express = require('express');
const config = loadSatelliteConfig({ clientId: 'fortuna-precios', area: 'precios' });
const auth = createSatelliteAuth({ config });
const app = express();
app.get('/auth/start', (req, res) => auth.start(req, res));
app.get('/auth/callback', (req, res) => auth.callback(req, res));
app.get('/', (req, res, next) => auth.requireAccess(req, res, next, { redirect: true }), (_req, res) => res.send('ok'));

function call(server, pathname, cookie = '') {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port: server.address().port, path: pathname,
      headers: cookie ? { Cookie: cookie } : {},
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject);
    req.end();
  });
}

function cookie(response, marker) {
  const values = Array.isArray(response.headers['set-cookie']) ? response.headers['set-cookie'] : [];
  return values.find((value) => value.includes(marker) && !value.includes('Max-Age=0'))?.split(';')[0] || '';
}

async function main() {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const start = await call(server, '/auth/start');
    const state = new URL(start.headers.location).searchParams.get('state');
    const callback = await call(server, `/auth/callback?code=${'c'.repeat(43)}&state=${state}`, cookie(start, '-auth='));
    const sessionCookie = cookie(callback, '-precios=');
    assert.ok(sessionCookie, 'debe crear sesion satelite');

    hangIntrospection = true;
    const startedAt = Date.now();
    const response = await call(server, '/', sessionCookie);
    const elapsed = Date.now() - startedAt;
    assert.equal(response.status, 503);
    assert.match(response.body, /ERP no disponible/);
    assert.ok(elapsed >= 100 && elapsed < 1500, `timeout fuera de rango: ${elapsed}ms`);
    console.log(`[auth timeout] PASS en ${elapsed}ms`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
