#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const packageName = require('../package.json').name;
const isOro = packageName === 'oroclub-app';
const area = isOro ? 'oro' : 'precios';
const clientId = isOro ? 'fortuna-oro' : 'fortuna-precios';
const appOrigin = `https://${isOro ? 'oro' : 'precio'}.fortuna24.es`;
const erpOrigin = 'https://erp.fortuna24.es';
const instanceId = isOro
  ? '11111111-1111-4111-8111-111111111111'
  : '22222222-2222-4222-8222-222222222222';
const clientSecret = `${area}-test-client-secret-with-at-least-32-bytes`;
const delegation = 'd'.repeat(43);

process.env.APP_ENV = 'production';
process.env.APP_BASE_URL = appOrigin;
process.env.ERP_BASE_URL = erpOrigin;
process.env.SERVICE_AUTH_ENABLED = '1';
process.env.SERVICE_CLIENT_SECRET = clientSecret;
process.env.SERVICE_INSTANCE_ID = instanceId;
process.env.APP_VERSION = 'test-sha';
process.env.QUIET = '1';

const NativeResponse = global.Response;
const upstream = { introspectionActive: true, fail: false, calls: [], tokenCalls: 0 };
global.fetch = async (url, options = {}) => {
  upstream.calls.push({ url: String(url), options });
  if (upstream.fail) throw new Error('ERP offline');
  if (String(url) === `${erpOrigin}/auth/token`) {
    upstream.tokenCalls += 1;
    return new NativeResponse(JSON.stringify({ delegation, token_type: 'opaque', expires_at: Date.now() + 3_600_000 }), {
      status: 200, headers: { 'content-type': 'application/json' },
    });
  }
  if (String(url) === `${erpOrigin}/auth/introspect`) {
    return new NativeResponse(JSON.stringify(upstream.introspectionActive ? {
      active: true,
      area,
      companyIds: [10],
      user: { id: 7, username: 'operador', displayName: 'Operador', role: 'worker' },
      expiresAt: Date.now() + 3_600_000,
    } : { active: false }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (String(url).startsWith(`${erpOrigin}/api/v1/`)) {
    return new NativeResponse(JSON.stringify({ ok: true, source: 'erp' }), {
      status: 200, headers: { 'content-type': 'application/json' },
    });
  }
  throw new Error(`Unexpected upstream URL: ${url}`);
};

const app = require('../server.js');
const { cookieNames, loadSatelliteConfig } = require('../lib/satellite-auth');
const config = loadSatelliteConfig({ clientId, area });
const names = cookieNames(config);

function call(server, pathname, { method = 'GET', headers = {}, body = '' } = {}) {
  return new Promise((resolve, reject) => {
    const address = server.address();
    const req = http.request({
      host: '127.0.0.1', port: address.port, path: pathname, method,
      headers: { ...headers, ...(body ? { 'content-length': Buffer.byteLength(body) } : {}) },
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function cookieFrom(response, name) {
  const values = Array.isArray(response.headers['set-cookie'])
    ? response.headers['set-cookie'] : [response.headers['set-cookie'] || ''];
  const selected = values.find((value) => value.startsWith(`${name}=`));
  return selected ? selected.split(';')[0] : '';
}

async function main() {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const publicConfig = await call(server, '/env.js');
    assert.equal(publicConfig.status, 200);
    assert.match(publicConfig.body, /"apiUrl":"\/api"/);
    assert.match(publicConfig.body, /"version":"test-sha"/);
    assert.doesNotMatch(publicConfig.body, /apiKey|secret|delegation/i);
    assert.equal(fs.readFileSync(path.join(__dirname, '..', 'js', 'api.js'), 'utf8').includes('X-API-Key'), false);

    const start = await call(server, `/auth/start?return=${encodeURIComponent(`${erpOrigin}/v2/hoy`)}`);
    assert.equal(start.status, 302);
    const authorize = new URL(start.headers.location);
    assert.equal(authorize.origin, erpOrigin);
    assert.equal(authorize.pathname, '/auth/authorize');
    assert.equal(authorize.searchParams.get('client_id'), clientId);
    assert.equal(authorize.searchParams.get('redirect_uri'), `${appOrigin}/auth/callback`);
    assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');
    assert.match(authorize.searchParams.get('state'), /^[A-Za-z0-9_-]{43}$/);
    const authCookie = cookieFrom(start, names.auth);
    assert.match(authCookie, new RegExp(`^${names.auth}=`));
    assert.match(start.headers['set-cookie'][0], /Secure/);
    assert.doesNotMatch(start.headers['set-cookie'][0], /Domain=/i);

    const wrongState = await call(server, `/auth/callback?code=${'c'.repeat(43)}&state=${'x'.repeat(43)}`, {
      headers: { Cookie: authCookie },
    });
    assert.equal(wrongState.status, 400);
    assert.equal(upstream.tokenCalls, 0);

    const restart = await call(server, '/auth/start');
    const nextAuthorize = new URL(restart.headers.location);
    const nextAuthCookie = cookieFrom(restart, names.auth);
    const callback = await call(server, `/auth/callback?code=${'c'.repeat(43)}&state=${nextAuthorize.searchParams.get('state')}`, {
      headers: { Cookie: nextAuthCookie },
    });
    assert.equal(callback.status, 302);
    assert.equal(callback.headers.location, '/');
    const sessionCookie = cookieFrom(callback, names.session);
    assert.match(sessionCookie, new RegExp(`^${names.session}=`));
    assert.equal(upstream.tokenCalls, 1);

    const home = await call(server, '/', { headers: { Cookie: sessionCookie } });
    assert.equal(home.status, 200);
    assert.match(home.body, /Volver a Hoy/);
    assert.doesNotMatch(home.body, /login-pass|current-password/);

    const sessionScript = await call(server, '/session.js', { headers: { Cookie: sessionCookie } });
    assert.equal(sessionScript.status, 200);
    assert.match(sessionScript.body, /"username":"operador"/);
    assert.doesNotMatch(sessionScript.body, new RegExp(delegation));
    const csrfToken = /"csrfToken":"([A-Za-z0-9_-]{43})"/.exec(sessionScript.body)[1];

    const read = await call(server, '/api/metal-prices?metal=gold', { headers: { Cookie: sessionCookie } });
    assert.equal(read.status, 200);
    assert.deepEqual(JSON.parse(read.body), { ok: true, source: 'erp' });
    const proxyCall = upstream.calls.find((entry) => entry.url.includes('/api/v1/metal-prices'));
    assert.equal(proxyCall.options.headers['X-Service-Delegation'], delegation);
    assert.equal(proxyCall.options.headers['X-Service-Target-Instance'], instanceId);
    assert.equal(JSON.stringify(proxyCall.options.headers).includes('X-API-Key'), false);

    const mutationPath = '/api/gold-purchases';
    const rejectedMutation = await call(server, mutationPath, {
      method: 'POST', headers: { Cookie: sessionCookie, Origin: appOrigin, 'content-type': 'application/json' }, body: '{}',
    });
    assert.equal(rejectedMutation.status, 403);
    const permittedOrDenied = await call(server, mutationPath, {
      method: 'POST',
      headers: { Cookie: sessionCookie, Origin: appOrigin, 'X-CSRF-Token': csrfToken, 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(permittedOrDenied.status, isOro ? 200 : 403);

    upstream.introspectionActive = false;
    const revoked = await call(server, '/', { headers: { Cookie: sessionCookie } });
    assert.equal(revoked.status, 302);
    assert.equal(revoked.headers.location, '/auth/start');

    const thirdStart = await call(server, '/auth/start');
    const thirdAuthorize = new URL(thirdStart.headers.location);
    upstream.introspectionActive = true;
    const thirdCallback = await call(server, `/auth/callback?code=${'e'.repeat(43)}&state=${thirdAuthorize.searchParams.get('state')}`, {
      headers: { Cookie: cookieFrom(thirdStart, names.auth) },
    });
    const thirdSession = cookieFrom(thirdCallback, names.session);
    upstream.fail = true;
    const unavailable = await call(server, '/', { headers: { Cookie: thirdSession } });
    assert.equal(unavailable.status, 503);

    console.log(`[auth delegation ${area}] PASS`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    global.fetch = undefined;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
