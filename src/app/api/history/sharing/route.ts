import { audit } from "@/lib/audit";
import { actorFromRequest } from "@/lib/auth/actor";
import { listHistorySharing, setHistorySharing } from "@/lib/db/repo";

/**
 * Con qué consultorios comparte el paciente su historia clínica (las notas de los otros).
 * Solo el propio paciente la ve y la cambia.
 */
export async function GET(req: Request) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  if (actor.role !== "paciente" || !actor.patientId) return Response.json({ error: "Solo para pacientes." }, { status: 403 });
  return Response.json({ organizations: await listHistorySharing(actor.patientId) });
}

export async function PATCH(req: Request) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  if (actor.role !== "paciente" || !actor.patientId) return Response.json({ error: "Solo para pacientes." }, { status: 403 });
  const body = (await req.json().catch(() => ({}))) as { organizationId?: unknown; share?: unknown };
  if (typeof body.organizationId !== "string" || typeof body.share !== "boolean") {
    return Response.json({ error: "Indicá organizationId y share." }, { status: 400 });
  }
  if (!(await setHistorySharing(actor.patientId, body.organizationId, body.share))) {
    return Response.json({ error: "No te atendés en ese consultorio." }, { status: 404 });
  }
  await audit({
    action: "patient.sharing",
    actor,
    resourceType: "organization",
    resourceId: body.organizationId,
    patientId: actor.patientId,
    detail: body.share ? "compartir historia: sí" : "compartir historia: no",
    req,
  });
  return Response.json({ organizations: await listHistorySharing(actor.patientId) });
}
