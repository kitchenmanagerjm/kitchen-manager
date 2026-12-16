# Kitchen Manager: reglas de trabajo

App web en HTML/JS sin framework, con Supabase, publicada en GitHub Pages. Cada archivo de `js/` es una IIFE que expone su API en `window` (por ejemplo `kmApp`, `kmRoles`, `kmCaja`, `kmCola`, `kmTamano`).

## Reglas permanentes

- **Base de datos:** no la toques desde el código ni con scripts (sin migraciones, SQL ni policies). La app usa solo `supabaseClient`. Los cambios de base los aplica Claude desde el chat, aparte.
- **Subir a GitHub:** no subas sin preguntar. La excepción son los cambios visuales de bajo riesgo que el dueño autorice explícitamente.
- **Archivos que no van al repositorio:** capturas, respaldos ni archivos `.json` / `.xlsx`.
- **Textos de la app:** siempre en "tú".
- **Commits:** con la cuenta JoseMarioPL.
- **Fechas:** siempre la fecha local (`hoyLocalISO()` y `fechaLocalISO()` en `js/app.js`), nunca `toISOString().slice(0, 10)` (eso es UTC y desde las 20:00 de Bolivia da el día siguiente). Los instantes que se guardan (`updated_at`, `deleted_at`) sí van en UTC.
- **Roles:** los permisos se consultan con `kmRoles.tiene(...)` (ver `js/roles.js`).
  - Cocina no ve montos ni costos.
  - El cajero no ve costos.
  - Solo el administrador reactiva lo anulado y elimina definitivamente.
- **No romper lo existente:** a 100 % de tamaño y en modo normal, la app tiene que verse igual que antes de un cambio que no lo pida.
- **Reportes:** de 15 líneas como máximo; tabla de pruebas solo si algo falla.

## Pruebas

Las pruebas viven fuera del repositorio, en la carpeta hermana `pruebas kitchen-manager`: Playwright con Supabase simulado; nunca tocan la base real. Se corren desde esa carpeta:

| Comando | Cuándo |
|---|---|
| `node correr.js --relacionadas` | Después de cada cambio: solo las pruebas de los archivos tocados (mapa en `pruebas-por-archivo.json`). |
| `node correr.js --rapido` | Humo antes de cada commit (caja, permisos, pestañas, roles, pagos, cola). |
| `node correr.js --paralelo 4` | Batería completa, una vez por lote de cambios. |
| `node correr.js --tour` | Recorrido guiado: solo si el cambio toca encabezado, pestañas, `js/tour.js` o `index.html` de forma importante, y una vez por semana. |
| `node validar-commit.js <commit> [modo]` | Después de cada commit, en segundo plano, sobre una copia exportada de ese commit; solo hay que mirar si falla. |

Ejecuta solo lo necesario:
- por commit, las relacionadas y el modo rápido;
- la batería completa en paralelo, una vez por lote.
