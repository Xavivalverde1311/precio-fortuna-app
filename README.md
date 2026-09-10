# precio-fortuna-app

PWA de consulta de precios de oro/plata y compras registradas. Es una aplicacion
de trabajo separada del ERP y no permite escrituras sobre compras.

## Acceso seguro

La identificacion se realiza una vez en el ERP mediante codigo opaco, PKCE y
`state`. Precios guarda la delegacion solo en servidor y entrega al navegador
una cookie host-only HttpOnly propia. Cada shell y cada llamada `/api/*` vuelve
a comprobar en ERP la sesion de origen, el permiso `precios` y las unidades.
Una retirada de permiso o logout se aplica en la siguiente peticion; un timeout
del ERP responde 503 y nunca concede acceso.

`/env.js` expone unicamente `apiUrl` y `version`. No existen API keys, secretos,
tokens o datos personales en assets, service worker o cache. El proxy solo
acepta GET/HEAD de precios y compras. La interfaz mantiene `Volver a Hoy`.

## Configuracion

Partir de `.env.example`. Para activar el acceso son obligatorios:

- `APP_ENV`: `development`, `test`, `staging` o `production`.
- `APP_BASE_URL`: origen exacto de Precios; HTTPS en entornos administrados.
- `ERP_BASE_URL`: origen exacto del ERP; HTTPS en entornos administrados.
- `SERVICE_AUTH_ENABLED=1`.
- `SERVICE_CLIENT_SECRET`: secreto aleatorio de al menos 32 bytes, solo servidor.
- `SERVICE_INSTANCE_ID`: UUID propio de esta instancia.
- `APP_VERSION`: SHA o version publica.

La configuracion incompleta falla cerrada con 503. No hay valores productivos
por defecto ni cookie compartida entre subdominios.

## Desarrollo y pruebas

```bash
npm ci
npm test
npm run check
```

Node y npm estan fijados en `.nvmrc` y `package.json`. GitHub Actions solo
verifica: la publicacion se coordinara con el mismo candidato compatible de ERP
y Oro, nunca mediante un push automatico de este repositorio.
