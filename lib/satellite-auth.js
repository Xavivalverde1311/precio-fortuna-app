'use strict';

const crypto = require('node:crypto');

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const AUTH_TTL_MS = 5 * 60 * 1000;
const FETCH_TIMEOUT_MS = 5000;
const MAX_PROXY_BODY_BYTES = 12 * 1024 * 1024;

function opaqueToken() {
  return crypto.randomBytes(32).toString('base64url');
}

function exactOrigin(raw, label) {
  let parsed;
  try { parsed = new URL(String(raw || '')); } catch (_error) { throw new Error(`${label} no es valido`); }
  if (parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) {
    throw new Error(`${label} debe contener solo el origen`);
  }
  return parsed.origin;
}

function loadSatelliteConfig({ clientId, area, env = process.env } = {}) {
  if (!['fortuna-oro', 'fortuna-precios'].includes(clientId) || !['oro', 'precios'].includes(area)) {
    throw new TypeError('Unknown Fortuna24 satellite');
  }
  const environment = String(env.APP_ENV || 'development').trim().toLowerCase();
  if (!['development', 'test', 'staging', 'production'].includes(environment)) {
    throw new Error('APP_ENV no es valido');
  }
  const enabledValue = String(env.SERVICE_AUTH_ENABLED || '0').trim();
  if (!['0', '1'].includes(enabledValue)) throw new Error('SERVICE_AUTH_ENABLED debe ser 0 o 1');
  const enabled = enabledValue === '1';
  const authFetchTimeoutMs = Number(env.AUTH_FETCH_TIMEOUT_MS || FETCH_TIMEOUT_MS);
  if (!Number.isSafeInteger(authFetchTimeoutMs) || authFetchTimeoutMs < 100 || authFetchTimeoutMs > FETCH_TIMEOUT_MS) {
    throw new Error('AUTH_FETCH_TIMEOUT_MS debe estar entre 100 y 5000');
  }
  const defaultPort = area === 'oro' ? 3003 : 3004;
  const appOrigin = exactOrigin(env.APP_BASE_URL || `http://localhost:${defaultPort}`, 'APP_BASE_URL');
  const erpOrigin = exactOrigin(env.ERP_BASE_URL || 'http://localhost:3000', 'ERP_BASE_URL');
  const clientSecret = String(env.SERVICE_CLIENT_SECRET || '');
  const targetInstanceId = String(env.SERVICE_INSTANCE_ID || '').trim().toLowerCase();
  if (enabled && Buffer.byteLength(clientSecret, 'utf8') < 32) {
    throw new Error('SERVICE_CLIENT_SECRET debe contener al menos 32 bytes aleatorios');
  }
  if (enabled && !UUID_PATTERN.test(targetInstanceId)) {
    throw new Error('SERVICE_INSTANCE_ID debe ser un UUID valido');
  }
  if (['staging', 'production'].includes(environment)) {
    if (!appOrigin.startsWith('https://') || !erpOrigin.startsWith('https://')) {
      throw new Error('Los origenes administrados deben usar HTTPS');
    }
  }
  return Object.freeze({
    area,
    appOrigin,
    authFetchTimeoutMs,
    callbackUrl: `${appOrigin}/auth/callback`,
    clientId,
    clientSecret,
    enabled,
    environment,
    erpOrigin,
    targetInstanceId,
    version: String(env.APP_VERSION || 'dev'),
  });
}

function parseCookies(header) {
  const result = {};
  for (const part of String(header || '').split(';')) {
    const separator = part.indexOf('=');
    if (separator < 1) continue;
    const name = part.slice(0, separator).trim();
    try { result[name] = decodeURIComponent(part.slice(separator + 1).trim()); } catch (_error) { /* ignore */ }
  }
  return result;
}

function cookieNames(config) {
  const prefix = ['staging', 'production'].includes(config.environment) ? '__Host-' : '';
  return Object.freeze({
    auth: `${prefix}f24-${config.environment}-${config.area}-auth`,
    session: `${prefix}f24-${config.environment}-${config.area}`,
  });
}

function cookieValue(name, value, { maxAge, secure, clear = false } = {}) {
  const parts = [
    `${name}=${clear ? '' : encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${clear ? 0 : Math.max(1, Math.floor(maxAge / 1000))}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

function jsonForScript(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

function readBody(req, limit = MAX_PROXY_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        const error = new Error('PAYLOAD_TOO_LARGE');
        error.status = 413;
        reject(error);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function fetchWithTimeout(fetchImpl, url, options, timeoutMs = FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...options, signal: controller.signal, redirect: 'manual' });
  } finally {
    clearTimeout(timer);
  }
}

function allowedApi(area, method, pathname) {
  const read = method === 'GET' || method === 'HEAD';
  if (area === 'precios') {
    return read && (/^\/metal-prices(?:\/|$)/.test(pathname) || /^\/gold-purchases(?:\/|$)/.test(pathname));
  }
  if (area === 'oro') {
    if (/^\/gold-purchases(?:\/|$)/.test(pathname)) return true;
    if (pathname === '/dni/scan') return method === 'POST';
    return read && /^\/metal-prices(?:\/|$)/.test(pathname);
  }
  return false;
}

function createSatelliteAuth({ config, fetchImpl = global.fetch, clock = Date.now } = {}) {
  if (!config || typeof fetchImpl !== 'function') throw new TypeError('Satellite auth dependencies are required');
  const names = cookieNames(config);
  const secure = ['staging', 'production'].includes(config.environment);
  const authTransactions = new Map();
  const sessions = new Map();

  function prune(now = clock()) {
    for (const [id, value] of authTransactions) if (value.expiresAt < now) authTransactions.delete(id);
    for (const [id, value] of sessions) if (value.expiresAt < now) sessions.delete(id);
  }

  function sessionFromRequest(req) {
    prune();
    const id = parseCookies(req.headers.cookie)[names.session];
    if (!TOKEN_PATTERN.test(String(id || ''))) return null;
    const value = sessions.get(id);
    return value ? { id, ...value } : null;
  }

  async function erpPost(pathname, body) {
    let response;
    try {
      response = await fetchWithTimeout(fetchImpl, `${config.erpOrigin}${pathname}`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          Authorization: `Basic ${Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64')}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      }, config.authFetchTimeoutMs);
    } catch (_error) {
      const error = new Error('ERP_UNAVAILABLE');
      error.status = 503;
      throw error;
    }
    let data = {};
    try { data = await response.json(); } catch (_error) { /* invalid upstream body */ }
    if (!response.ok) {
      const error = new Error('ERP_AUTH_REJECTED');
      error.status = response.status === 401 || response.status === 403 ? 401 : 503;
      throw error;
    }
    return data;
  }

  async function introspect(session) {
    const result = await erpPost('/auth/introspect', {
      delegation: session.delegation,
      target_instance_id: config.targetInstanceId,
    });
    if (!result?.active || result.area !== config.area || !Array.isArray(result.companyIds) || !result.companyIds.length) {
      return null;
    }
    return result;
  }

  function unavailable(res) {
    res.set('Cache-Control', 'no-store');
    return res.status(503).send('Esta aplicacion todavia no esta configurada de forma segura.');
  }

  function start(req, res) {
    if (!config.enabled) return unavailable(res);
    const now = clock();
    const state = opaqueToken();
    const verifier = opaqueToken();
    const authId = opaqueToken();
    const requestedReturn = String(req.query.return || '');
    const returnUrl = requestedReturn === `${config.erpOrigin}/v2/hoy`
      ? requestedReturn : `${config.erpOrigin}/v2/hoy`;
    authTransactions.set(authId, { state, verifier, returnUrl, expiresAt: now + AUTH_TTL_MS });
    const authorize = new URL('/auth/authorize', config.erpOrigin);
    authorize.search = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: config.callbackUrl,
      state,
      code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      target_instance_id: config.targetInstanceId,
    }).toString();
    res.set('Cache-Control', 'no-store');
    res.set('Referrer-Policy', 'no-referrer');
    res.setHeader('Set-Cookie', cookieValue(names.auth, authId, { maxAge: AUTH_TTL_MS, secure }));
    return res.redirect(authorize.toString());
  }

  async function callback(req, res) {
    res.set('Cache-Control', 'no-store');
    res.set('Referrer-Policy', 'no-referrer');
    if (!config.enabled) return unavailable(res);
    const queryKeys = Object.keys(req.query).sort();
    if (JSON.stringify(queryKeys) !== JSON.stringify(['code', 'state'])) {
      return res.status(400).send('La respuesta de acceso no es valida.');
    }
    const authId = parseCookies(req.headers.cookie)[names.auth];
    const transaction = TOKEN_PATTERN.test(String(authId || '')) ? authTransactions.get(authId) : null;
    authTransactions.delete(authId);
    if (
      !transaction || transaction.expiresAt < clock() ||
      !TOKEN_PATTERN.test(String(req.query.code || '')) || req.query.state !== transaction.state
    ) {
      return res.status(400).send('La respuesta de acceso no es valida.');
    }
    let tokenResult;
    try {
      tokenResult = await erpPost('/auth/token', {
        grant_type: 'authorization_code',
        code: String(req.query.code),
        redirect_uri: config.callbackUrl,
        code_verifier: transaction.verifier,
        target_instance_id: config.targetInstanceId,
      });
    } catch (error) {
      return res.status(error.status || 503).send('No se ha podido comprobar el acceso. Intentalo de nuevo.');
    }
    if (!TOKEN_PATTERN.test(String(tokenResult.delegation || '')) || !Number.isSafeInteger(tokenResult.expires_at)) {
      return res.status(503).send('No se ha podido comprobar el acceso. Intentalo de nuevo.');
    }
    const sessionId = opaqueToken();
    sessions.set(sessionId, {
      delegation: tokenResult.delegation,
      expiresAt: tokenResult.expires_at,
      csrfToken: opaqueToken(),
      returnUrl: transaction.returnUrl,
    });
    res.setHeader('Set-Cookie', [
      cookieValue(names.auth, '', { maxAge: 0, secure, clear: true }),
      cookieValue(names.session, sessionId, {
        maxAge: Math.max(1, tokenResult.expires_at - clock()), secure,
      }),
    ]);
    return res.redirect('/');
  }

  async function requireAccess(req, res, next, { redirect = false } = {}) {
    if (!config.enabled) return unavailable(res);
    const session = sessionFromRequest(req);
    if (!session) return redirect ? res.redirect('/auth/start') : res.status(401).json({ error: 'SESSION_REQUIRED' });
    let access;
    try { access = await introspect(session); } catch (error) {
      return res.status(error.status || 503).send('ERP no disponible. Intentalo de nuevo en unos segundos.');
    }
    if (!access) {
      sessions.delete(session.id);
      res.setHeader('Set-Cookie', cookieValue(names.session, '', { maxAge: 0, secure, clear: true }));
      return redirect ? res.redirect('/auth/start') : res.status(401).json({ error: 'SESSION_EXPIRED' });
    }
    req.f24Session = session;
    req.f24Access = access;
    return next();
  }

  function sessionScript(req, res) {
    res.type('application/javascript');
    res.set('Cache-Control', 'no-store');
    return res.send(`window.__SESSION__=${jsonForScript({
      user: req.f24Access.user,
      csrfToken: req.f24Session.csrfToken,
      returnUrl: req.f24Session.returnUrl,
    })};`);
  }

  function logout(req, res) {
    const session = sessionFromRequest(req);
    if (session) sessions.delete(session.id);
    res.setHeader('Set-Cookie', cookieValue(names.session, '', { maxAge: 0, secure, clear: true }));
    res.set('Cache-Control', 'no-store');
    return res.json({ logoutUrl: `${config.erpOrigin}/logout` });
  }

  async function proxy(req, res) {
    const relativePath = req.originalUrl.slice('/api'.length) || '/';
    const parsed = new URL(relativePath, config.erpOrigin);
    if (!allowedApi(config.area, req.method, parsed.pathname)) {
      return res.status(403).json({ error: 'ACTION_NOT_ALLOWED' });
    }
    const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    if (mutating) {
      if (req.get('origin') !== config.appOrigin || req.get('x-csrf-token') !== req.f24Session.csrfToken) {
        return res.status(403).json({ error: 'CSRF_REJECTED' });
      }
    }
    let body;
    try { body = mutating ? await readBody(req) : undefined; } catch (error) {
      return res.status(error.status || 400).json({ error: error.message });
    }
    const headers = {
      Accept: req.get('accept') || 'application/json',
      Authorization: `Basic ${Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64')}`,
      'X-Service-Delegation': req.f24Session.delegation,
      'X-Service-Target-Instance': config.targetInstanceId,
    };
    if (body?.length && req.get('content-type')) headers['Content-Type'] = req.get('content-type');
    let upstream;
    try {
      upstream = await fetchWithTimeout(fetchImpl, `${config.erpOrigin}/api/v1${relativePath}`, {
        method: req.method,
        headers,
        body: body?.length ? body : undefined,
      }, 60_000);
    } catch (_error) {
      return res.status(503).json({ error: 'ERP_UNAVAILABLE' });
    }
    const responseBody = Buffer.from(await upstream.arrayBuffer());
    res.status(upstream.status);
    res.set('Cache-Control', 'no-store');
    res.type(upstream.headers.get('content-type') || 'application/json');
    return res.send(responseBody);
  }

  return Object.freeze({
    callback,
    config,
    logout,
    proxy,
    requireAccess,
    sessionFromRequest,
    sessionScript,
    start,
  });
}

module.exports = {
  AUTH_TTL_MS,
  FETCH_TIMEOUT_MS,
  allowedApi,
  cookieNames,
  createSatelliteAuth,
  loadSatelliteConfig,
  parseCookies,
};
