import { actorFromRequest } from "@/lib/auth/actor";
import { audit } from "@/lib/audit";
import { listIndicationsForPatient } from "@/lib/db/mobile-repo";

/**
 * Indicaciones del paciente (app móvil): lo que su profesional le dejó al firmar
 * una consulta — resumen en lenguaje simple, recetas aprobadas y órdenes de
 * estudios. Solo el propio paciente, solo de sus consultorios. No incluye la
 * nota clínica: eso queda en la historia que maneja el profesional.
 */
export async function GET(req: Request) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  if (actor.role !== "paciente" || !actor.patientId) {
    return Response.json({ error: "Solo para pacientes." }, { status: 403 });
  }
  const orgName = new Map(actor.orgs.map((o) => [o.id, o.name]));
  const items = await listIndicationsForPatient(
    actor.patientId,
    actor.orgs.map((o) => o.id),
  );
  await audit({
    action: "patient.read",
    actor,
    resourceType: "indications",
    resourceId: actor.patientId,
    patientId: actor.patientId,
    req,
  });
  return Response.json({
    ok: true,
    items: items.map(({ organizationId, ...i }) => ({ ...i, organization: orgName.get(organizationId) ?? "" })),
  });
}
