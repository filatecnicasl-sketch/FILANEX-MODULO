# AGENTS.md

This file provides guidance to Verdent when working with code in this repository.

## Table of Contents

1. Commonly Used Commands
2. High-Level Architecture & Structure
3. Key Rules & Constraints
4. Development Hints

## Commands

Backend (`server/`):

- `npm install` — install dependencies (also installs Playwright Chromium via postinstall).
- `npm run dev` — start API with `--watch` on `PORT` (default `4700`).
- `npm start` — start API in production mode.
- `node scripts/limpiar-pruebas.mjs` — clean temporary stress-test data/users.
- `server\scripts\backup-mongo.cmd` — run `mongodump` to `server\backups\...`.

Frontend (`client/`):

- `npm install` — install dependencies.
- `npm run dev` — Vite dev server (default `5173`).
- `npm run build` — build static assets to `dist/`.
- `npm run lint` — run oxlint.
- `npm run preview` — preview the production build.

Stress testing:

- Set `STRESS_TEST=true` before starting the server to relax rate limiting (`100000 req/min`).
- Example: `set STRESS_TEST=true && node src/index.js` (Windows) or `STRESS_TEST=true node src/index.js`.
- Run `node scripts/stress-test.js <email> <password>` against a running server.

Production (single port):

- Build the client, then run the server: it serves `client/dist` statically on the same port as the API.

## Architecture

FILANEX / NEXOSPRO is a multi-tenant SaaS for invoicing, workshop management, and telephony, with an optional local/on-premise deployment.

- **Backend**: Node.js + Express + Mongoose. Entry point: `server/src/index.js`.
- **Frontend**: React + Vite + Tailwind CSS. Entry point: `client/src/main.jsx`.
- **Database**: MongoDB. One platform database (`filanex_plataforma`) holds accounts and tenants; each company gets its own business database (`filanex_<slug>`).
- **Files**: abstracted through `server/src/services/storage.js`. Local filesystem by default; switches to S3/R2-compatible storage when `R2_ENDPOINT`/`R2_ACCESS_KEY`/`R2_SECRET_KEY`/`R2_BUCKET` are set.
- **VeriFactu**: invoice registrations are created synchronously and sent to AEAT asynchronously; a retry job (`server/src/services/verifactu-reintento.js`) handles failures in the background.
- **PWA**: service worker at `client/public/sw.js`, manifest at `client/public/manifest.webmanifest`, offline queue in `client/src/lib/colaOffline.js` and `client/src/hooks/useSync.js`.

### Request/response lifecycle

1. Express receives request.
2. Public routes (`/api/auth`, `/api/health`, `/api/telefonia` webhook) bypass auth.
3. `/api/admin/tenants` requires auth but no company context.
4. All other `/api/*` routes require JWT (`Authorization: Bearer <token>`).
5. `middlewareEmpresa` reads the company (`db` + `t`/`slug`) from the JWT and stores it in `AsyncLocalStorage` (`server/src/models/tenant.js`).
6. `idempotencia` middleware deduplicates `POST/PUT/DELETE` using `Idempotencia-Key` header.
7. Route handlers use tenant models (`modeloTenant` proxies) that automatically resolve to the correct company database.

### Subsystem relationships

```mermaid
flowchart TB
    Browser -->|HTTP / static| Express
    Express -->|JWT auth| AuthRoutes
    Express -->|API| ApiRouter
    ApiRouter -->|context| MiddlewareEmpresa
    MiddlewareEmpresa -->|AsyncLocalStorage| TenantModels
    TenantModels -->|useDb| MongoDB[(MongoDB Atlas / local)]
    ApiRouter --> VeriFactu
    ApiRouter --> StorageAdapter
    StorageAdapter -->|R2_* set?| S3[(Cloudflare R2 / S3)]
    StorageAdapter -->|fallback| Disk[(uploads/ certificados/)]
    Browser -->|PWA cache/sw| SW[Service Worker]
    Browser -->|offline writes| IndexedDB
    SW -->|sync when online| ApiRouter
```

## Key Rules & Constraints

- **Multi-tenancy via context, not params**: never hard-code a database name in route handlers. Use `modeloTenant(...)` and the `AsyncLocalStorage` context set by `middlewareEmpresa`.
- **File storage abstraction**: always use `server/src/services/storage.js` (`guardarArchivo`, `leerArchivo`, `borrarArchivo`) instead of direct `fs` writes for uploaded files or certificates.
- **Atomic numbering**: use `tomarNumeroFacturaVentaAtomico()` and `tomarNumeroOrdenTrabajoAtomico()` from `server/src/services/numeracion.js`. Do not use the old `tomarNumero()` helper for these flows.
- **VeriFactu must not block HTTP responses**: the `emitir` endpoint creates the registration and invoice, then sends to AEAT in the background (`enviarRegistroVerifactu(...).catch(() => {})`). Failures are retried by `verifactu-reintento.js`.
- **Rate limiting**: `STRESS_TEST=true` is required to run load tests; otherwise the general API limiter (`300 req/min` by default) blocks aggressive scripts.
- **Do not commit `.env` or certificates**: `server/.env` and `*.pfx` are gitignored. The AEAT certificate path is configured locally and never uploaded.
- **CORS is restricted**: allowed origins are `FRONTEND_URL`, `localhost:4700`, `localhost:5173`, and their `127.0.0.1` equivalents.
- **Production runs on one port**: `npm run build` in `client/` produces `client/dist`; the server serves it and the API together from `PORT`.
- **Context can be lost across async boundaries** (especially after multer/file uploads). Capture `req.contextoEmpresa` and restore with `conContexto(...)` when calling tenant-model code after an external async call.

## Recordatorio permanente en cada sesión

Al empezar cada conversación, leer `PENDIENTES.md` y recordarle al
usuario en una o dos líneas los puntos que sigan sin hacer, destacando los que
tengan plazo cercano (los marcados "antes de enero"). Hacerlo sin interrumpir
lo que esté pidiendo en ese momento. Cuando un punto se complete, quitarlo del
archivo; cuando se acuerde algo nuevo que quede para más adelante, añadirlo.

## Revisión permanente de propuestas

- Cuando Francis solicite revisar propuestas, consultar directamente el buzón del servidor en modo de solo lectura, incluyendo todos los clientes y las propuestas pendientes y recientes. No pedir capturas si el acceso disponible permite consultar el buzón.
- Analizar cada propuesta pendiente, revisar sus antecedentes y plantear a Francis soluciones concretas, distinguiendo lo comprobado, lo publicado y lo pendiente de verificar. Priorizar las incidencias que impidan trabajar o puedan afectar al histórico o a la impresión.
- No responder, enviar comunicaciones ni cambiar el estado de las propuestas sin autorización expresa de Francis; para Montiel, no cerrar incidencias sin confirmación de Raquel. Si el acceso falla, comunicarlo sin afirmar que no hay propuestas.

## Verificación obligatoria antes de publicar

- **Versiones antes y después de cada despliegue (acordado 09/12/2026):** consultar la versión realmente servida en el entorno de destino y comprobar que las fuentes de partida reproducen ese artefacto o que sus diferencias están justificadas. Antes de publicar, verificar que la candidata conserva las correcciones ya publicadas y registrar la versión candidata y la de reversión. Después, contrastar `/api/version`, el artefacto que carga el navegador, `/api/health` y el flujo afectado sin escrituras de prueba en producción. Si no coinciden o no se puede verificar la base, detener el despliegue o revertirlo según corresponda.

- **Demo autorizada por defecto (acordado 30/11/2026):** tras verificar los cambios, instalarlos sin pedir otra confirmación en el tenant de demo aislado `demototal`, o en la demo que el usuario indique para esa tarea. Comprobar antes que la versión candidata y la base no afectan a producción. Si el aislamiento no se puede verificar, detener el despliegue e informar del bloqueo.
- **Autorización expresa obligatoria para producción (reiterado 18/11/2026):** no publicar ni desplegar en el programa utilizado por los clientes, ni escribir en sus datos, sin permiso explícito para esa acción. No enviar respuestas a Montiel/Raquel ni cambiar el estado de sus propuestas sin permiso explícito. La autorización de demo no se extiende a producción ni a comunicaciones. Presentar primero los resultados y los borradores para su aprobación.

- **Iniciativa y fiabilidad (acordado 09/11/2026):** proponer de forma proactiva un entorno demo/pruebas aislado para cambios que afecten a datos o procesos importantes, sin esperar a que el usuario lo sugiera. La prioridad del usuario es la fiabilidad, verificar antes de publicar y evitar pérdidas de tiempo a sus clientes.
- Un usuario «demo» dentro del tenant real NO aísla los datos. Usar un tenant y una base de datos de pruebas separados, comprobar ese aislamiento antes de escribir y reproducir la configuración, permisos, formatos y casos afectados. Copiar solo los datos necesarios, anonimizarlos cuando sea posible y no copiar secretos ni activar envíos reales de correo, AEAT u otras integraciones.
- Mostrar al usuario los resultados del circuito completo en pruebas y sus límites antes de solicitar autorización para publicar. Tras el despliegue autorizado, verificar la versión servida y el funcionamiento en producción sin pruebas destructivas sobre datos reales; para las incidencias de Montiel, obtener la confirmación de Raquel antes de cerrar las propuestas.
- Antes de subir o desplegar cambios, reproducir el problema y comprobar el circuito completo afectado: editar, vaciar campos, guardar, volver a abrir, consultar historial e imprimir cuando corresponda. Ejecutar las comprobaciones de sintaxis, lint, compilación y regresión aplicables.
- Para taller, ejecutar `node scripts/prueba-regresion-taller.mjs` y `node scripts/prueba-impresion-taller.mjs` desde `server/`, con el cliente de desarrollo activo. La primera usa una base temporal `filanex_test_*` y `TEST_MONGODB_URI` (por defecto, MongoDB en `127.0.0.1:27019`); nunca usar datos reales para pruebas de escritura.
- Verificar textos largos y más líneas que las previstas en el formato tanto en impresión del navegador como en PDF. Comprobar errores de conexión y guardados simultáneos en el editor de formatos.
- No marcar propuestas como resueltas ni afirmar que un cambio está publicado sin resultados verificables. Distinguir comprobación local, despliegue y confirmación del cliente. No atribuir fallos a la caché sin evidencia.
- No publicar ni responder propuestas sin autorización del usuario. Si falta una comprobación, explicar cuál antes de dar el trabajo por terminado.

## Development Hints

- **Adding a new API endpoint**: add the route file under `server/src/routes/`, import it in `server/src/routes/index.js`, and mount it after `requiereAuth`/`middlewareEmpresa` unless it must be public. Use tenant models via `modeloTenant` if you add a new collection.
- **Adding a new frontend page**: create the component in `client/src/pages/` (or an existing submodule folder), add the route in `client/src/App.jsx`, and add the navigation link in `client/src/components/Layout.jsx`.
- **Modifying CI/CD or deploy config**: update `render.yaml` (backend), `netlify.toml` / `client/public/_redirects` (frontend), and environment variables in `.env.example`.
- **Running database scripts**: most scripts use `process.env.MONGODB_URI_BASE || "mongodb://localhost:27017"` and accept the database name as a CLI argument. Run them from `server/`.
- **Resetting atomic counters**: `node scripts/reset-contadores.mjs [dbName]` deletes the `contadors` collection; the next numbered document will re-initialize from `max + 1`.
- **Testing PWA offline**: build the client, start the server in production mode, register the service worker, then enable airplane mode and retry queued writes.
- **Avoid `fs` directly in routes that handle uploads**: use the storage adapter so the same code works on local disk and S3/R2.
