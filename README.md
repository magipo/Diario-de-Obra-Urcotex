# Diario de Obra · PWA multiusuario

Aplicación instalable para registrar partes diarios por obra, industrial, trabajadores, tareas e incidencias.

- **Autenticación:** Clerk con **nombre de usuario y contraseña**; sin acceso por email.
- **Datos:** Supabase con Row Level Security y Clerk como proveedor de autenticación externo.
- **Identidad:** Urcotex Inmobiliaria.
- **Equipos:** varios equipos por parte de industrial, cada uno con trabajadores, tareas e incidencias.

## Perfiles

- **Jefe de obra (administrador):** gestiona obras, usuarios y asignaciones; consulta y edita todas las obras.
- **Encargado:** consulta y edita únicamente las obras que tiene asignadas.

## Probar sin claves

Abre `index.html` mediante un servidor web o ejecuta `npm start`. En modo demostración, pulsa uno de los perfiles de prueba o entra con su usuario (`jefe`, `laura` o `pedro`). Los datos se guardan en el navegador.

> El modo demostración sirve para validar la experiencia. No debe utilizarse como almacenamiento definitivo de información real.

## Activación multiusuario con Clerk + Supabase

Sigue la guía completa **[CLERK_MIGRATION.md](CLERK_MIGRATION.md)**. Resumen:

1. Crea una aplicación en Clerk, exige Username + Password, desactiva email/teléfono como identificadores y activa la integración Supabase.
2. Añade Clerk como proveedor de autenticación externo en Supabase.
3. Ejecuta completo `supabase/schema.sql`.
4. Rellena `config.js` con `clerkPublishableKey`, `supabaseUrl` y `supabaseAnonKey`.
5. Despliega `admin-users` con `CLERK_SECRET_KEY` y `APP_ORIGIN`.

El jefe de obra crea usuarios y contraseñas desde la app. El acceso se hace con nombre de usuario, nunca con correo. La primera cuenta de Clerk que accede se convierte en jefe de obra si no existe ningún administrador activo.

```bash
supabase functions deploy admin-users --no-verify-jwt
supabase secrets set CLERK_SECRET_KEY=sk_...
supabase secrets set APP_ORIGIN=https://tu-dominio.example
```

La clave `CLERK_SECRET_KEY` y la `service_role` de Supabase nunca deben incluirse en `config.js` ni en el navegador.

## Exportación a Excel

Desde **Historial → Exportar Excel**, selecciona obra, fecha inicial y fecha final. El libro contiene:

- `Partes`: una fila por equipo, con industrial, trabajadores del equipo, total de empresa, tareas e incidencias.
- `Resumen diario`: industriales, trabajadores, partes e incidencias por fecha.
- `Por industrial`: días registrados, partes y suma de trabajadores por día.

## Seguridad

- Las políticas RLS usan el ID de Clerk (`auth.jwt()->>'sub'`).
- El jefe/administrador accede a todas las obras.
- El encargado solo accede a sus asignaciones.
- Las altas, bajas, roles y contraseñas se gestionan en la Edge Function con la Admin API de Clerk; los usuarios se crean con `username`, sin email.
- Los usuarios desactivados se banean en Clerk.
- El diario queda auditado con usuario creador y fechas de creación/modificación.

## Estructura

- `index.html`, `styles.css`, `app.js`: aplicación PWA.
- `config.js`: claves públicas de Clerk y Supabase.
- `vendor-clerk.js`: Clerk JS + localización española.
- `vendor.js`: Supabase JS.
- `vendor-xlsx.js`: Excel con estilos.
- `supabase/schema.sql`: tablas, funciones y políticas RLS para Clerk.
- `supabase/functions/admin-users/index.ts`: gestión segura de usuarios Clerk.
- `CLERK_MIGRATION.md`: configuración paso a paso.
- `manifest.webmanifest`, `sw.js`: instalación y caché de la PWA.

## Equipos de trabajo dentro de cada parte

Cada parte de industrial puede contener varios equipos:

- Elige el **número de equipos** con `+` y `−`.
- Cada equipo tiene nombre, trabajadores, tareas e incidencias.
- El total de trabajadores del industrial y de la obra se calcula automáticamente.
- Los partes antiguos se leen como un único `Equipo 1`.

## Desarrollo

```bash
npm install
npm run build:clerk   # regenera vendor-clerk.js si cambias la versión de Clerk
npm start
```
