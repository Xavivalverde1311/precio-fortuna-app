# precio-fortuna-app

PWA de **supervisión** (solo lectura) del precio del oro/plata y de las compras registradas en el ERP Fortuna. Pensada para Maria y Xavi, no para trabajadores.

Se sirve en **https://precio.fortuna24.es**.

## Arquitectura

- Servidor **Express** que sirve estáticos e inyecta `window.__ENV__` con `apiUrl` + `apiKey` vía `/env.js`.
- **Auth integrada con el ERP**: cada request a la shell SPA (`/`, `/foo/...`) verifica la cookie de sesión contra `GET https://erp.fortuna24.es/api/v1/auth/session`.
  - Sin sesión → redirect a `https://erp.fortuna24.es/login?return=<url>`
  - Con sesión pero sin área `precios` → página "Sin acceso — Pide a Maria que te habilite Precios"
  - Con sesión y área `precios` → sirve `index.html`
- La cookie del ERP se comparte vía `COOKIE_DOMAIN=.fortuna24.es` (configurado en el ERP, no aquí).
- Frontend vanilla JS modular (`js/api.js`, `js/calc.js`, `js/price.js`, `js/history.js`, `js/app.js`), sin build step.
- Consume los endpoints del ERP existente:
  - `GET /api/v1/metal-prices?metal=gold|silver`
  - `GET /api/v1/metal-prices/history?metal=...&range=1d|1w|1m|1y`
  - `GET /api/v1/gold-purchases?year=YYYY&limit=N`
  - `GET /api/v1/gold-purchases/:id` (para traer piezas detalladas)
- Service Worker `sw.js` v1: network-first para `/api/`, cache-first para estáticos.

## Variables de entorno

| Variable | Default | Uso |
|----------|---------|-----|
| `PORT`    | `3004`   | Puerto del server. oroclub-app usa 3003. |
| `API_URL` | `https://erp.fortuna24.es/api/v1` | Base del ERP para el frontend. |
| `API_KEY` | `""` (vacío) | API key con scope **read** (sin permiso para crear compras). |
| `ERP_BASE_URL` | `https://erp.fortuna24.es` | Base del ERP para la verificación de sesión del middleware de auth (sin `/api/v1`). |

## Correr local

```bash
cd precio-fortuna-app
npm install
API_KEY=la_key_de_solo_lectura ERP_BASE_URL=http://localhost:3000 node server.js
# -> Precio Fortuna PWA en http://localhost:3004 (ERP: http://localhost:3000)
```

Para que el redirect a login funcione en dev, el ERP debe estar corriendo en `ERP_BASE_URL`.

Después abrir http://localhost:3004 en el navegador.

## Despliegue (IONOS VPS)

1. **Crear API key read-only** en el ERP para esta app (distinta de la de oroclub-app).
2. **Clonar el repo** en `/var/www/precio-fortuna-app` en el VPS.
3. **PM2**:
   ```bash
   cd /var/www/precio-fortuna-app
   npm install --omit=dev
   PORT=3004 API_KEY=xxx ERP_BASE_URL=https://erp.fortuna24.es pm2 start server.js --name precio-fortuna
   pm2 save
   ```
4. **Nginx**: vhost para `precio.fortuna24.es` que reverse-proxea al `localhost:3004`.
5. **SSL**: `certbot --nginx -d precio.fortuna24.es`.
6. **DNS**: `A precio.fortuna24.es -> 82.223.202.195`.

## Estructura

```
precio-fortuna-app/
  index.html          # entrada, carga scripts modulares en orden
  server.js           # Node HTTP minimal, sirve /env.js con la API key
  package.json
  manifest.json       # PWA manifest
  sw.js               # service worker v1
  icons/              # icon-192.svg, icon-512.svg
  css/app.css
  js/
    api.js            # wrapper fetch con X-API-Key
    calc.js           # precio <-> margen + tests inline
    price.js          # tab Precio (home): hero, gráfica, calc
    history.js        # tab Compras: summary + lista con margen/mercado
    app.js            # nav entre tabs
```

## Separación con oroclub-app

- oroclub-app es la app **operativa** (trabajadores registran compras). Puerto 3003. API key con permisos write.
- precio-fortuna-app es la app de **supervisión** (Maria, Xavi). Puerto 3004. API key solo read. No hay flujo de compra, ni DNI scanner, ni firmas.

## Tests

- `js/calc.js` incluye assertions inline que corren al cargar (output `console.log`, no rompen producción).
- Verificar en DevTools: `window.__calcTestsOk === true`.
- Runner node: `npm test` ejecuta todos los tests (calc + auth-timeout).

## Codigo compartido con oroclub-app (`/shared`)

`calc.js` y `utils/html.js` son **fuente unica en `/shared`**. No editar el fichero de esta app directamente — editarlo en `/shared/<modulo>` y sincronizar:

```bash
npm run sync-shared
```

El script `shared/scripts/sync-shared.js` copia los ficheros bit-a-bit a `oroclub-app/js/` y `precio-fortuna-app/js/` y verifica con SHA-256 que son identicos. Falla ruidosamente si algo no coincide.

Idealmente se ejecuta como pre-commit hook en cada repo.
