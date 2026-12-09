import postgres from "postgres";
import { sslFor } from "./ssl";

/**
 * Postgres connection (Neon, región aws-us-east-1). One pooled client per
 * process, cached on `globalThis` so it survives dev hot-reload.
 *
 * - `DATABASE_URL` is the **pooled** connection string (host con `-pooler`,
 *   PgBouncer en modo transacción). `prepare: false` is required for that pooler.
 * - Schema lives out-of-band: `npm run db:migrate` (see `scripts/migrate.mts`),
 *   never on the request path, against `DATABASE_URL_DIRECT` (host sin `-pooler`).
 * - Cada entorno (dev/test/prod) es un branch del mismo proyecto de Neon.
 */
export type Sql = ReturnType<typeof postgres>;

const globalForDb = globalThis as unknown as { __sql?: Sql };

export function getSql(): Sql {
  if (globalForDb.__sql) return globalForDb.__sql;

  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      "DATABASE_URL no está configurada. Copiá la connection string pooled de Neon (host con -pooler) a .env.local — ver .env.example.",
    );
  }

  globalForDb.__sql = postgres(url, {
    prepare: false,
    max: Number(process.env.DB_POOL_MAX ?? 10),
    idle_timeout: 20,
    connection: { application_name: "clavdia" },
    // Neon exige TLS; un Postgres local no. El `sslmode` de la URL (si hay) gana.
    ssl: sslFor(url),
  });
  return globalForDb.__sql;
}
