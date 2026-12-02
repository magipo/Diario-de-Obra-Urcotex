# Diario de Obra · Guía rápida

## Probar ahora

1. Abre la aplicación desde el servidor o vista previa.
2. Pulsa **Jefe de obra** para probar la administración completa.
3. Pulsa **Encargado** para comprobar que solo accede a sus obras asignadas.
4. También puedes escribir los usuarios de demostración `jefe`, `laura` o `pedro`; la demo no requiere contraseña.
5. En Ajustes puedes **reiniciar los datos de demostración**.

## Uso diario

1. Selecciona la obra en la parte superior.
2. Selecciona el día.
3. Pulsa **Añadir parte**.
4. Elige el industrial o crea uno con `+`.
5. Indica trabajadores y tareas realizadas.
6. Añade incidencias si las hay y guarda.

Para descargar el diario: **Historial → Excel**, elige obra y rango de fechas.

## Varios equipos del mismo industrial

1. Crea o edita el parte del industrial.
2. En **Número de equipos de trabajo**, pulsa `+` o `−`.
3. Rellena para cada equipo:
   - Nombre.
   - Número de trabajadores.
   - Tareas realizadas.
   - Incidencias, si las hay.
4. El total de trabajadores se calcula automáticamente.

El Excel descarga una fila por equipo, con las columnas **Equipo**, **Trabajadores del equipo** y **Trabajadores total empresa**.

## Activar usuarios reales

Sigue `CLERK_MIGRATION.md`. Necesitarás:

- Clerk: publishable key, Username + Password activados, email/teléfono desactivados como identificadores y dominio de la integración Supabase.
- Supabase: URL, clave pública/anon y proveedor Clerk configurado.
- Ejecutar `supabase/schema.sql`.
- Desplegar `admin-users` y configurar `CLERK_SECRET_KEY`.
- Publicar en HTTPS.

En la versión real, el jefe crea cada usuario con su contraseña y se los comunica. El acceso nunca pide email. Sin claves, la app funciona en modo demostración local.
