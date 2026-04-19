# precio-fortuna-app

PWA de **supervisión** (solo lectura) del precio del oro/plata y de las compras registradas en el ERP Fortuna. Pensada para Maria y Xavi, no para trabajadores.

Se sirve en **https://precio.fortuna24.es**.

## Arquitectura

- Servidor Node HTTP minimal (sin dependencias) que sirve estáticos e inyecta `window.__ENV__` con `apiUrl` + `apiKey` vía `/env.js`.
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
| `API_URL` | `https://erp.fortuna24.es/api/v1` | Base del ERP. |
| `API_KEY` | `""` (vacío) | API key con scope **read** (sin permiso para crear compras). |

## Correr local

```bash
cd precio-fortuna-app
API_KEY=la_key_de_solo_lectura node server.js
# -> Precio Fortuna PWA en http://localhost:3004
```

Después abrir http://localhost:3004 en el navegador.

## Despliegue (IONOS VPS)

1. **Crear API key read-only** en el ERP para esta app (distinta de la de oroclub-app).
2. **Clonar el repo** en `/var/www/precio-fortuna-app` en el VPS.
3. **PM2**:
   ```bash
   cd /var/www/precio-fortuna-app
   PORT=3004 API_KEY=xxx pm2 start server.js --name precio-fortuna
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
