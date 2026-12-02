# Migración de autenticación a Clerk

La app usa **Clerk** para identidad (acceso, sesiones, contraseñas y usuarios) y
**Supabase** para datos (obras, industriales, partes y permisos RLS).

## Configuración obligatoria

### 1. Clerk
1. Crea una aplicación en [Clerk Dashboard](https://dashboard.clerk.com/).
2. En **User & Authentication → Email, Phone, Username**, configura:
   - **Username**: activado y usado como identificador de acceso.
   - **Password**: activado.
   - **Email y teléfono**: desactivados como identificadores, para que no se
     solicite correo al entrar ni al crear usuarios.
   - Restringe el cambio de nombre de usuario por parte de los usuarios.
   El registro público puede desactivarse: el jefe de obra crea los accesos
   desde la app y comunica a cada persona su **usuario y contraseña**.
3. En **Configure → Integrations → Supabase**, activa la integración y copia
   el **Clerk domain**.
4. Copia la **Publishable key** (`pk_...`) en `config.js` como
   `clerkPublishableKey`.

### 2. Supabase
1. Ve a **Authentication → Sign In / Providers → Add provider → Clerk**.
2. Pega el dominio de Clerk.
3. Copia la URL del proyecto y la clave pública/anon en `config.js`.
4. Ejecuta **todo** `supabase/schema.sql` en SQL Editor.

> **Importante:** el esquema es para una instalación nueva. Cambia `profiles.id`
> y las columnas de usuario a `text`, porque los IDs de Clerk son cadenas como
> `user_...`. No lo ejecutes sobre una base con datos antiguos sin hacer antes
> una copia y revisar la migración. Si solo probaste la app y aún no tienes
> datos reales, lo más sencillo es usar un proyecto Supabase limpio.

### 3. Edge Function de administración

El jefe de obra crea y gestiona usuarios desde la app. La función verifica el
token de Clerk antes de usar la Admin API.

```bash
supabase functions deploy admin-users --no-verify-jwt
supabase secrets set CLERK_SECRET_KEY=sk_live_o_sk_test_...
supabase secrets set APP_ORIGIN=https://tu-dominio-de-la-app
```

`SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` están disponibles en el entorno
de Edge Functions. La `CLERK_SECRET_KEY` **nunca** debe ponerse en `config.js`
ni en el navegador.

Para typecheck local de la función:

```bash
cd supabase/functions
npx deno install
npx deno check --node-modules-dir=auto admin-users/index.ts
```

## Primer acceso

El acceso se realiza siempre con **nombre de usuario y contraseña**, nunca con
correo electrónico. El jefe de obra crea ambos datos desde **Gestión →
Usuarios** y se los comunica a cada persona.

La primera cuenta de Clerk que inicia sesión se convierte en **jefe de obra**
si no existe ningún administrador activo. Para ese primer acceso, crea en
Clerk un usuario con nombre de usuario y contraseña. Después podrá crear los
demás usuarios y asignarles obras desde la app.

También puedes promover manualmente:

```sql
update public.profiles set role = 'admin' where username = 'jefe';
```

## Seguridad

- Las políticas RLS usan `auth.jwt()->>'sub'`, el ID de Clerk.
- Las altas, bajas, contraseñas y roles se hacen en la Edge Function con
  `CLERK_SECRET_KEY`; nunca en el cliente.
- Los usuarios desactivados se banean en Clerk y pierden el acceso.
- Los partes conservan el ID histórico del autor aunque se elimine el usuario.

## Desarrollo sin claves

Si `config.js` está vacío, la app sigue en **modo demostración local** y no
carga Clerk.
