import { getSql } from "@/lib/db/connection";

/**
 * Límite de intentos con bloqueo creciente, guardado en Postgres (el servidor
 * es serverless: un Map en memoria no sirve). Se usa en el login y en el pedido
 * de códigos para que una contraseña no se pueda adivinar por fuerza bruta.
 */
const WINDOW_MS = 24 * 60 * 60 * 1000; // los fallos se olvidan tras 24 h sin intentos
const BASE_LOCK_S = 15 * 60; // primer bloqueo: 15 min, luego se duplica
const MAX_LOCK_S = 24 * 60 * 60;

export interface ThrottleRule {
  key: string;
  /** Fallos tolerados antes de bloquear. */
  max: number;
}

/** IP del cliente (Vercel pone la real al final de x-forwarded-for / en x-real-ip). */
export function clientIp(req: Request): string {
  const real = req.headers.get("x-real-ip");
  if (real) return real.trim();
  const xff = req.headers.get("x-forwarded-for");
  return xff ? xff.split(",").pop()!.trim() : "unknown";
}

/** Segundos que faltan para que se libere el bloqueo más largo; 0 si ninguno aplica. */
export async function lockedForSeconds(keys: string[]): Promise<number> {
  if (keys.length === 0) return 0;
  const rows = (await getSql()`
    SELECT locked_until FROM auth_throttle
    WHERE key IN ${getSql()(keys)} AND locked_until > now()`) as unknown as { locked_until: Date }[];
  const now = Date.now();
  return rows.reduce((m, r) => Math.max(m, Math.ceil((new Date(r.locked_until).getTime() - now) / 1000)), 0);
}

/** Cuenta un fallo; si supera `max`, bloquea con duración creciente. */
export async function recordFailure({ key, max }: ThrottleRule): Promise<void> {
  const sql = getSql();
  const now = new Date();
  const cutoff = new Date(now.getTime() - WINDOW_MS);
  const [r] = (await sql`
    INSERT INTO auth_throttle (key, failures, window_start)
    VALUES (${key}, 1, ${now})
    ON CONFLICT (key) DO UPDATE SET
      failures = CASE WHEN auth_throttle.window_start < ${cutoff} THEN 1 ELSE auth_throttle.failures + 1 END,
      window_start = CASE WHEN auth_throttle.window_start < ${cutoff} THEN ${now} ELSE auth_throttle.window_start END
    RETURNING failures`) as unknown as { failures: number }[];
  if (r.failures >= max) {
    const lockS = Math.min(MAX_LOCK_S, BASE_LOCK_S * 2 ** (r.failures - max));
    await sql`UPDATE auth_throttle SET locked_until = ${new Date(now.getTime() + lockS * 1000)} WHERE key = ${key}`;
  }
}

export async function clearFailures(key: string): Promise<void> {
  await getSql()`DELETE FROM auth_throttle WHERE key = ${key}`;
}

export const lockMessage = (seconds: number) =>
  `Demasiados intentos. Probá de nuevo en ${Math.max(1, Math.ceil(seconds / 60))} min o usá «Olvidé mi contraseña».`;
