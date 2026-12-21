
/* Supabase client configuration.
   Use only the public Publishable / anon key.
   NEVER use the service_role or Secret key here.
   Vercel injects the correct values per environment at build time. */

const SUPABASE_URL = 'YOUR_SUPABASE_URL';

const SUPABASE_ANON_KEY = 'YOUR_SUPABASE_ANON_KEY';

const isConfigured =
  !SUPABASE_URL.startsWith('YOUR_') &&
  !SUPABASE_ANON_KEY.startsWith('YOUR_');

const db = isConfigured && window.supabase
  ? window.supabase.createClient(
      SUPABASE_URL,
      SUPABASE_ANON_KEY,
      {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: false
        }
      }
    )
  : null;
