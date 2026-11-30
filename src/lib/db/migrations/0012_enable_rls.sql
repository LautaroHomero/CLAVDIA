-- Supabase expone el schema `public` por la API REST (PostgREST) con una clave
-- "anon" que es pública. Sin RLS, cualquiera con esa clave podría leer o editar
-- pacientes, usuarios (hashes de PIN) y consultas. La app NO usa esa API: entra
-- directo por Postgres con el rol `postgres`, que ignora RLS. Por eso alcanza con
-- activar RLS sin políticas (deniega todo a anon/authenticated) y quitar permisos.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t.tablename);
  END LOOP;
END $$;

-- Tablas que se creen más adelante tampoco quedan abiertas a esos roles.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
