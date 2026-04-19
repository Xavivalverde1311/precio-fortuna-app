'use strict';

/**
 * Test unitario del timeout del middleware requireErpAuth.
 *
 * Simulamos un ERP que nunca responde (fetch que cuelga) y verificamos que
 * el server corta la espera y devuelve 503 antes de llegar al timeout
 * general de node/test. Si el fetch no llevara AbortController, este test
 * se colgaria hasta el timeout natural de supertest/fetch nodeo (segundos).
 *
 * Ejecucion: `node tests/auth-timeout.test.js`
 */

const assert = require('node:assert/strict');
const http = require('node:http');

// Monkey-patch global fetch ANTES de requerir el server: queremos que TODOS
// los fetch que haga el server (solo el de auth) queden colgados hasta que
// salte el AbortController.
const originalFetch = global.fetch;
let resolveHanging;
global.fetch = (_url, init = {}) => new Promise((resolve, reject) => {
  resolveHanging = resolve;
  // Honor AbortSignal: si salta, rechazamos con AbortError (mismo comportamiento
  // que el fetch real del runtime de node).
  if (init.signal) {
    if (init.signal.aborted) {
      const err = new Error('aborted');
      err.name = 'AbortError';
      return reject(err);
    }
    init.signal.addEventListener('abort', () => {
      const err = new Error('aborted');
      err.name = 'AbortError';
      reject(err);
    });
  }
  // Si nadie aborta, jamas resolvemos (simula ERP colgado).
});

// Timeout muy corto para no alargar los tests.
process.env.AUTH_FETCH_TIMEOUT_MS = '150';
process.env.ERP_BASE_URL = 'http://localhost:1';
process.env.API_KEY = 'test';

const app = require('../server.js');

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer(app).listen(0, () => resolve(server));
  });
}

function httpGet(port, path) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, method: 'GET', path, headers: { Cookie: 'sess=abc' } },
      (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => resolve({ status: res.statusCode, body }));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

async function main() {
  const server = await startServer();
  const { port } = server.address();
  try {
    const start = Date.now();
    const resp = await httpGet(port, '/');
    const elapsed = Date.now() - start;
    // Verifica que devuelve 503 (no 502).
    assert.equal(resp.status, 503, `status debia ser 503, fue ${resp.status}`);
    assert.match(resp.body, /ERP no disponible/);
    // Verifica que cortamos cerca del timeout y no esperamos eternamente.
    assert.ok(elapsed < 1500, `tardo demasiado: ${elapsed}ms`);
    console.log(`OK auth-timeout (${elapsed}ms, status ${resp.status})`);
  } finally {
    server.close();
    if (resolveHanging) resolveHanging({ status: 500, ok: false, text: async () => '', json: async () => ({}) });
    global.fetch = originalFetch;
  }
}

main().catch((err) => {
  console.error('FAIL auth-timeout:', err.message);
  process.exit(1);
});
