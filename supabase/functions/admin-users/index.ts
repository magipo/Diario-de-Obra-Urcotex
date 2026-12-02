// Supabase Edge Function: gestión de usuarios de Clerk por un jefe de obra.
// Desplegar: supabase functions deploy admin-users --no-verify-jwt
// Secretos: CLERK_SECRET_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
// Opcional: APP_ORIGIN (origen exacto de la PWA para CORS)
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { createClerkClient, verifyToken } from 'npm:@clerk/backend@3.34.0';

const allowedOrigin = (Deno.env.get('APP_ORIGIN') || '*').replace(/\/$/, '');
const cors = {
  'Access-Control-Allow-Origin': allowedOrigin,
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' }
  });
}

function splitName(fullName: string) {
  const clean = fullName.trim().replace(/\s+/g, ' ');
  const parts = clean.split(' ');
  return { firstName: parts.shift() || clean, lastName: parts.join(' ') };
}

function cleanProjectIds(ids: unknown) {
  return Array.isArray(ids)
    ? [...new Set(ids.filter(id => typeof id === 'string'))]
    : [];
}

function cleanUsername(value: unknown) {
  return String(value || '').trim().toLowerCase().replace(/^@+/, '');
}

function validUsername(username: string) {
  return /^[a-z0-9._-]{3,32}$/.test(username);
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);

  try {
    const clerkSecret = Deno.env.get('CLERK_SECRET_KEY');
    if (!clerkSecret) return json({ error: 'Falta CLERK_SECRET_KEY en la función' }, 500);

    const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    if (!token) return json({ error: 'Sesión no válida' }, 401);

    // Verifica el token de sesión de Clerk.
    const verified = await verifyToken(token, {
      secretKey: clerkSecret,
      authorizedParties: allowedOrigin === '*' ? undefined : [allowedOrigin]
    });
    const clerkUserId = verified?.sub;
    if (!clerkUserId) return json({ error: 'Sesión de Clerk no válida' }, 401);

    const url = Deno.env.get('SUPABASE_URL')!;
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const db = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });

    const { data: caller } = await db
      .from('profiles')
      .select('role, active')
      .eq('id', clerkUserId)
      .single();

    if (!caller || caller.role !== 'admin' || !caller.active) {
      return json({ error: 'Solo un jefe de obra puede gestionar usuarios' }, 403);
    }

    const clerk = createClerkClient({ secretKey: clerkSecret });
    const body = await req.json();
    const action = body.action;
    const validRole = (role: string) => role === 'admin' || role === 'manager';
    const userId = String(body.userId || '');

    if (action === 'create') {
      const username = cleanUsername(body.username);
      const password = String(body.password || '');
      const fullName = String(body.fullName || '').trim();
      const role = String(body.role || 'manager');
      if (!validUsername(username) || !fullName) {
        return json({ error: 'Nombre y usuario son obligatorios. El usuario debe tener de 3 a 32 caracteres: letras, números, punto, guion o guion bajo.' }, 400);
      }
      if (password.length < 8) return json({ error: 'La contraseña debe tener al menos 8 caracteres' }, 400);
      if (!validRole(role)) return json({ error: 'Rol no válido' }, 400);

      const { firstName, lastName } = splitName(fullName);
      const user = await clerk.users.createUser({
        username,
        password,
        firstName,
        lastName: lastName || undefined,
        publicMetadata: { role }
      });

      const { error } = await db.from('profiles').upsert({
        id: user.id,
        username,
        full_name: fullName,
        role,
        active: true
      });
      if (error) {
        await clerk.users.deleteUser(user.id).catch(() => {});
        return json({ error: error.message }, 400);
      }

      const projectIds = cleanProjectIds(body.projectIds);
      if (projectIds.length && role === 'manager') {
        await db.from('project_members').insert(
          projectIds.map(projectId => ({ project_id: projectId, user_id: user.id }))
        );
      }
      return json({ user: { id: user.id, username, full_name: fullName, role, active: true } });
    }

    if (!userId) return json({ error: 'Falta el usuario' }, 400);

    if (action === 'update') {
      const fullName = String(body.fullName || '').trim();
      const username = cleanUsername(body.username);
      const role = String(body.role || 'manager');
      const active = Boolean(body.active);
      if (!fullName || !validUsername(username) || !validRole(role)) {
        return json({ error: 'Datos de usuario no válidos' }, 400);
      }
      if (userId === clerkUserId && (role !== 'admin' || !active)) {
        return json({ error: 'No puedes quitarte tu propio acceso de jefe de obra' }, 400);
      }

      const { firstName, lastName } = splitName(fullName);
      await clerk.users.updateUser(userId, {
        username,
        firstName,
        lastName,
        publicMetadata: { role }
      });

      if (active) await clerk.users.unbanUser(userId);
      else await clerk.users.banUser(userId);

      const { error } = await db.from('profiles').update({
        full_name: fullName,
        username,
        role,
        active
      }).eq('id', userId);
      if (error) return json({ error: error.message }, 400);

      if (Array.isArray(body.projectIds)) {
        const projectIds = cleanProjectIds(body.projectIds);
        await db.from('project_members').delete().eq('user_id', userId);
        if (projectIds.length && role === 'manager') {
          const { error: memberError } = await db.from('project_members').insert(
            projectIds.map(projectId => ({ project_id: projectId, user_id: userId }))
          );
          if (memberError) return json({ error: memberError.message }, 400);
        }
      }
      return json({ ok: true });
    }

    if (action === 'reset_password') {
      if (userId === clerkUserId) {
        return json({ error: 'Cambia tu propia contraseña desde Ajustes' }, 400);
      }
      const password = String(body.password || '');
      if (password.length < 8) {
        return json({ error: 'La contraseña debe tener al menos 8 caracteres' }, 400);
      }
      await clerk.users.updateUser(userId, { password, signOutOfOtherSessions: true });
      return json({ ok: true });
    }

    if (action === 'delete') {
      if (userId === clerkUserId) {
        return json({ error: 'No puedes eliminar tu propio usuario' }, 400);
      }
      await clerk.users.deleteUser(userId);
      await db.from('profiles').delete().eq('id', userId);
      return json({ ok: true });
    }

    return json({ error: 'Acción no válida' }, 400);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Error inesperado';
    return json({ error: message }, 500);
  }
});
