/**
 * TLS para la conexión a Postgres. Neon (y cualquier Postgres administrado)
 * exige TLS; un Postgres local de desarrollo normalmente no lo tiene.
 * Si la URL trae `sslmode`, postgres.js la respeta igual.
 */
export function sslFor(url: string): "require" | false {
  try {
    const host = new URL(url).hostname;
    if (host === "localhost" || host === "127.0.0.1" || host === "::1") return false;
  } catch {
    // URL rara: mejor exigir TLS.
  }
  return "require";
}
