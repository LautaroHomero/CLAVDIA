import { actorFromRequest } from "@/lib/auth/actor";
import { insurerCatalog } from "@/lib/domain/insurance";

/**
 * Catálogo de obras sociales y prepagas para sugerir al escribir la cobertura. Sin sesión (el alta
 * del paciente es antes de entrar) devuelve solo el catálogo común; el equipo ve además las que
 * agregó su consultorio.
 */
export async function GET(req: Request) {
  const actor = await actorFromRequest(req);
  return Response.json({ ok: true, ...(await insurerCatalog(actor ?? null)) });
}
