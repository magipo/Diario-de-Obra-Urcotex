// Configuración pública de Diario de Obra.
// NUNCA pongas aquí CLERK_SECRET_KEY ni SUPABASE_SERVICE_ROLE_KEY.
window.OBRA_CONFIG = {
  
};
  // Clerk Dashboard → API keys → Publishable key (empieza por pk_)
  clerkPublishableKey: 'pk_test_dGFsZW50ZWQtcGlnbGV0LTI5ODguY2xlcmsuYWNjb3VudHMuZGV2JA,
',

  // Supabase Dashboard → Project Settings → Data API / API Keys
  supabaseUrl: 'https://cmmuiqgepzmwjhqiczhp.supabase.co/rest/v1/',
  supabaseAnonKey: 'sb_publishable_5IzO8Sd4gVBM28yWbnqNiA_xng_a3BT'
};

// Para activar el modo multiusuario:
// 1) Configura Clerk como proveedor de terceros en Supabase (Authentication → Providers).
// 2) Rellena las tres claves públicas anteriores.
// 3) Ejecuta supabase/schema.sql.
// 4) Despliega la Edge Function admin-users y define CLERK_SECRET_KEY.
// Mientras falten claves, la app funciona como demostración local.
