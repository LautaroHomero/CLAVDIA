import { getUser } from "@/lib/db/repo";
import type { User } from "@/lib/domain/types";
import { claimsFromRequest } from "./session";

/**
 * Quién llama a los pasos de activación del segundo factor. NO usa `actorFromRequest`: ese devuelve
 * null a propósito para el equipo que todavía no activó el segundo factor, y justo esa persona
 * tiene que poder activarlo. Acá alcanza una sesión válida (contraseña correcta) de alguien del equipo.
 */
export async function staffFromSession(req: Request): Promise<{ user: User } | { error: Response }> {
  const claims = claimsFromRequest(req);
  const user = claims ? await getUser(claims.userId) : undefined;
  const revoked = user?.sessionsValidAfter && (claims?.iat ?? 0) < user.sessionsValidAfter;
  if (!claims || !user || revoked) {
    return { error: Response.json({ ok: false, error: "Iniciá sesión de nuevo." }, { status: 401 }) };
  }
  if (user.role === "paciente") {
    return { error: Response.json({ ok: false, error: "Solo para el equipo del consultorio." }, { status: 403 }) };
  }
  return { user };
}
