-- Supabase expone el schema `public` por la API REST (PostgREST) con una clave
-- "anon" que es pública. Sin RLS, cualquiera con esa clave podría leer o editar
-- pacientes, usuarios (hashes de PIN) y consultas. La app NO usa esa API: entra
-- directo por Postgres con el rol dueño, que ignora RLS. Por eso alcanza con
-- activar RLS sin políticas (deniega todo a anon/authenticated) y quitar permisos.
--
-- Los roles `anon` y `authenticated` existen solo en Supabase. En cualquier otro
-- Postgres (Neon, local) el REVOKE se saltea; RLS se activa igual en todos lados.
DO $$
DECLARE
  t record;
  has_roles boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
                   AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated');
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
    IF has_roles THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t.tablename);
    END IF;
  END LOOP;
  -- Tablas que se creen más adelante tampoco quedan abiertas a esos roles.
  IF has_roles THEN
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
  END IF;
END $$;
