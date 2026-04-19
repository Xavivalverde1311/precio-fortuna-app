'use strict';

/**
 * Precio Fortuna PWA — servidor de estaticos con auth contra el ERP.
 *
 * Flujo:
 *  1) El usuario entra a https://precio.fortuna24.es/
 *  2) Hacemos fetch a <ERP_BASE_URL>/api/v1/auth/session reenviando la cookie.
 *  3) 401  -> redirect a /login del ERP con ?return=<url actual>
 *     200 + areas sin "precios" -> pagina "Sin acceso"
 *     200 + areas con "precios" -> servimos index.html
 *
 * Los assets (css, js, icons, manifest, sw.js, /env.js) se sirven abiertos:
 *  - No hay secretos en el HTML/JS.
 *  - La API key de /env.js solo habilita el proxy de lectura del ERP, que a su vez
 *    exige esa key. Exponerla era el modelo anterior (basic auth solo protegia el HTML).
 *  - El gating real esta en la cookie de sesion del ERP y en `areas.includes('precios')`.
 */

const express = require('express');
const path = require('path');

const PORT = Number(process.env.PORT) || 3004;

// Escapa los 5 caracteres HTML inseguros (& < > " '). Inline por ahora;
// proxima iteracion lo centraliza en js/utils/html.js compartido.
function escapeHtml(s) {
  if (s == null) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
const API_URL = process.env.API_URL || 'https://erp.fortuna24.es/api/v1';
const API_KEY = process.env.API_KEY || '';
const ERP_BASE_URL = (process.env.ERP_BASE_URL || 'https://erp.fortuna24.es').replace(/\/+$/, '');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

// --- /env.js: inyecta la config del cliente (API base + key read-only). ---
// Publico: sin secretos reales (la API key del ERP ya exige login del lado del ERP
// para emitirla y tiene scope read-only; ademas el gating "precios" se valida antes).
app.get('/env.js', (_req, res) => {
  res.set('Content-Type', 'application/javascript');
  res.set('Cache-Control', 'no-store');
  res.send(`window.__ENV__={apiUrl:${JSON.stringify(API_URL)},apiKey:${JSON.stringify(API_KEY)}};`);
});

// --- Assets publicos: css, js, icons, manifest, sw.js ---
// No requieren auth: sin login real en el ERP no sirven para nada.
for (const dir of ['css', 'js', 'icons']) {
  app.use('/' + dir, express.static(path.join(__dirname, dir), { fallthrough: true }));
}
app.get('/manifest.json', (_req, res) => res.sendFile(path.join(__dirname, 'manifest.json')));
app.get('/sw.js', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, 'sw.js'));
});

// --- Middleware de auth contra ERP (solo para la home / SPA shell) ---
function currentExternalUrl(req) {
  // Host visible para el usuario (honor `X-Forwarded-Host` si viene del proxy).
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const proto = req.headers['x-forwarded-proto'] || (req.secure ? 'https' : 'http');
  return `${proto}://${host}${req.originalUrl}`;
}

function renderNoAccess(res, user) {
  res.set('Content-Type', 'text/html; charset=utf-8');
  res.set('Cache-Control', 'no-store');
  const who = user?.displayName || user?.username || '';
  // escapeHtml aplica a los 5 caracteres peligrosos (& < > " '). Antes solo
  // quitabamos [<>&] con un replace de solo primera ocurrencia (el regex no
  // llevaba /g, asi que "<<script>" solo perdia el primero). Ahora es un
  // escape real.
  const whoEsc = escapeHtml(who);
  const erpBaseEsc = escapeHtml(ERP_BASE_URL);
  res.status(403).send(`<!doctype html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sin acceso | Precio Fortuna</title>
<style>
  body{margin:0;background:#0f1115;color:#e8e8ee;font-family:-apple-system,system-ui,Segoe UI,Roboto,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh}
  .card{max-width:480px;padding:32px;background:#1a1d24;border-radius:16px;box-shadow:0 10px 30px rgba(0,0,0,.4)}
  h1{margin:0 0 12px;font-size:22px}
  p{line-height:1.5;color:#b8bac5}
  .who{color:#e8c06f;font-weight:600}
  a.btn{display:inline-block;margin-top:16px;padding:10px 18px;background:#e8c06f;color:#0f1115;border-radius:8px;text-decoration:none;font-weight:600}
  a.btn:hover{background:#f0ca7a}
  .logout{margin-left:10px;color:#b8bac5;font-size:13px}
</style>
</head>
<body>
<div class="card">
  <h1>Sin acceso a Precios</h1>
  <p>Hola${whoEsc ? ' <span class="who">' + whoEsc + '</span>' : ''}, tu cuenta no tiene habilitado el area <strong>Precios</strong>.</p>
  <p>Pide a Maria que te habilite <strong>Precios</strong> desde el ERP y vuelve a cargar esta pagina.</p>
  <a class="btn" href="${erpBaseEsc}/admin/usuarios">Abrir panel de usuarios</a>
  <a class="logout" href="${erpBaseEsc}/logout">Cerrar sesion</a>
</div>
</body></html>`);
}

// Timeout del fetch al ERP: si tarda mas de esto respondemos 503 al cliente
// para que pueda reintentar. Evita que la shell SPA quede colgada si el ERP
// se atasca (antes este fetch no tenia timeout y se quedaba eterno).
const AUTH_FETCH_TIMEOUT_MS = Number(process.env.AUTH_FETCH_TIMEOUT_MS) || 5000;

async function requireErpAuth(req, res, next) {
  const cookie = req.headers.cookie || '';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), AUTH_FETCH_TIMEOUT_MS);
  let data;
  try {
    const resp = await fetch(`${ERP_BASE_URL}/api/v1/auth/session`, {
      method: 'GET',
      headers: {
        'Cookie': cookie,
        'Accept': 'application/json',
        // Pasar X-Forwarded-For para auditoria (opcional).
        'X-Forwarded-For': req.headers['x-forwarded-for'] || req.ip || '',
      },
      signal: ctrl.signal,
    });
    if (resp.status === 401) {
      const ret = encodeURIComponent(currentExternalUrl(req));
      return res.redirect(`${ERP_BASE_URL}/login?return=${ret}`);
    }
    if (!resp.ok) {
      return res.status(502).send('Auth backend unavailable. Reintenta en unos segundos.');
    }
    data = await resp.json();
  } catch (err) {
    // AbortError => hemos cortado nosotros por timeout.
    if (err && (err.name === 'AbortError' || err.code === 'ABORT_ERR')) {
      return res.status(503).send('ERP no disponible, reintenta');
    }
    return res.status(502).send('Auth backend unreachable: ' + (err.message || 'network error'));
  } finally {
    clearTimeout(timer);
  }

  if (!data || !data.authenticated) {
    const ret = encodeURIComponent(currentExternalUrl(req));
    return res.redirect(`${ERP_BASE_URL}/login?return=${ret}`);
  }
  const areas = Array.isArray(data.areas) ? data.areas : [];
  if (!areas.includes('precios')) {
    return renderNoAccess(res, data.user);
  }
  req.erpUser = data.user;
  next();
}

// --- Home / SPA shell (protegida) ---
app.get(['/', '/index.html'], requireErpAuth, (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, 'index.html'));
});

// --- Catch-all para rutas de la SPA (tambien protegido) ---
app.use((req, res, next) => {
  if (req.method !== 'GET') return next();
  // Solo manejamos rutas sin extension como shell de SPA (/foo, /foo/bar).
  // Las rutas con extension (.js, .css, .map) que no matcheen un fichero caen a 404.
  if (path.extname(req.path)) {
    return res.status(404).send('Not Found');
  }
  // Verificar auth antes de devolver el shell.
  return requireErpAuth(req, res, () => {
    res.set('Cache-Control', 'no-store');
    res.sendFile(path.join(__dirname, 'index.html'));
  });
});

// Solo arrancar si se ejecuta directamente (para tests/imports).
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Precio Fortuna PWA en http://localhost:${PORT} (ERP: ${ERP_BASE_URL})`);
  });
}

module.exports = app;
