'use strict';

const express = require('express');
const path = require('node:path');
const { escapeHtml } = require('./js/utils/html.js');
const {
  createSatelliteAuth,
  loadSatelliteConfig,
} = require('./lib/satellite-auth');

const PORT = Number(process.env.PORT) || 3004;
const config = loadSatelliteConfig({ clientId: 'fortuna-precios', area: 'precios' });
const auth = createSatelliteAuth({ config });
const app = express();

app.disable('x-powered-by');
app.set('trust proxy', 1);

function renderNoAccess(res, user) {
  const who = escapeHtml(user?.displayName || user?.username || '');
  const today = escapeHtml(`${config.erpOrigin}/v2/hoy`);
  res.status(403).set('Cache-Control', 'no-store').type('html').send(`<!doctype html>
<html lang="es"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sin acceso | Precio Fortuna</title><style>
body{margin:0;background:#0f1115;color:#e8e8ee;font-family:Segoe UI,system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh}
.card{max-width:480px;padding:32px;background:#1a1d24;border-radius:16px}p{line-height:1.5;color:#b8bac5}.who{color:#e8c06f;font-weight:600}
a{display:inline-block;margin-top:16px;padding:12px 18px;background:#e8c06f;color:#0f1115;border-radius:8px;text-decoration:none;font-weight:600}
</style></head><body><div class="card"><h1>Sin acceso a Precios</h1>
<p>${who ? `<span class="who">${who}</span>, ` : ''}tu cuenta no tiene habilitada esta aplicacion.</p>
<p>Pide al responsable que revise tu permiso de Precios.</p><a href="${today}">Volver a Hoy</a></div></body></html>`);
}

function requirePriceAccess(req, res, next, options) {
  return auth.requireAccess(req, res, () => {
    if (req.f24Access.area !== 'precios') return renderNoAccess(res, req.f24Access.user);
    return next();
  }, options);
}

app.get('/env.js', (_req, res) => {
  res.type('application/javascript');
  res.set('Cache-Control', 'no-store');
  res.send(`window.__ENV__=${JSON.stringify({ apiUrl: '/api', version: config.version })};`);
});
app.get('/auth/start', (req, res) => auth.start(req, res));
app.get('/auth/callback', (req, res) => auth.callback(req, res));
app.post('/auth/logout', (req, res, next) => requirePriceAccess(req, res, next), (req, res) => {
  if (req.get('origin') !== config.appOrigin || req.get('x-csrf-token') !== req.f24Session.csrfToken) {
    return res.status(403).json({ error: 'CSRF_REJECTED' });
  }
  return auth.logout(req, res);
});

for (const directory of ['css', 'js', 'icons']) {
  app.use(`/${directory}`, express.static(path.join(__dirname, directory), { fallthrough: true }));
}
app.get('/manifest.json', (_req, res) => res.sendFile(path.join(__dirname, 'manifest.json')));
app.get('/sw.js', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, 'sw.js'));
});
app.get('/session.js', (req, res, next) => requirePriceAccess(req, res, next), (req, res) => auth.sessionScript(req, res));
app.get(['/', '/index.html'], (req, res, next) => requirePriceAccess(req, res, next, { redirect: true }), (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, 'index.html'));
});
app.use('/api', (req, res, next) => requirePriceAccess(req, res, next), (req, res) => auth.proxy(req, res));

app.use((req, res, next) => {
  if (req.method !== 'GET') return next();
  if (path.extname(req.path)) return res.status(404).send('Not Found');
  return requirePriceAccess(req, res, () => {
    res.set('Cache-Control', 'no-store');
    res.sendFile(path.join(__dirname, 'index.html'));
  }, { redirect: true });
});

if (require.main === module) {
  app.listen(PORT, '127.0.0.1', () => {
    if (!process.env.QUIET) console.log(`Precio Fortuna PWA en http://127.0.0.1:${PORT}`);
  });
}

module.exports = app;
