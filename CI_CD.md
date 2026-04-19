# CI/CD Precio Fortuna

Pipeline automatizado en `.github/workflows/deploy.yml`.

## Flujo

1. **test** — `npm ci` + `node --check` de `server.js` y `js/*.js`. Verifica que `require('./server.js')` exporta la app Express (necesario para los tests supertest).
2. **deploy-staging** — SCP a `/opt/precio-fortuna-staging` + `npm install --omit=dev` + `pm2 restart precio-fortuna-staging` (puerto 3005). Smoke test: `GET /` acepta 200/302/401 (el middleware puede redirigir si no hay sesion).
3. **deploy-prod** — SCP a `/opt/precio-fortuna-app` + `pm2 restart precio-fortuna` (puerto 3004). Smoke test idem.

Solo deploya en push a `main` (no en PRs).

## Secretos GitHub requeridos

En `Settings → Secrets and variables → Actions`:

- `VPS_HOST` — IP del VPS (82.223.202.195)
- `VPS_SSH_KEY` — clave privada SSH con acceso root

Estos mismos secretos ya existen en el repo `erp-contabilidad`. Copiar los valores:

```bash
gh secret set VPS_HOST --body "82.223.202.195" --repo <org>/precio-fortuna-app
gh secret set VPS_SSH_KEY < ~/.ssh/id_ed25519 --repo <org>/precio-fortuna-app
```

## Tests locales

```bash
node --check server.js
node -e "require('./server.js')"
```
