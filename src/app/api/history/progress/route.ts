import { audit } from "@/lib/audit";
import { actorFromRequest } from "@/lib/auth/actor";
import { listPhotosForPatient } from "@/lib/db/progress-repo";

/** Evolución con fotos del propio paciente: solo lo que su profesional dejó visible. */
export async function GET(req: Request) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  if (actor.role !== "paciente" || !actor.patientId) return Response.json({ error: "Solo para pacientes." }, { status: 403 });
  const photos = await listPhotosForPatient(actor.patientId);
  await audit({ action: "patient.read", actor, resourceType: "progress", resourceId: actor.patientId, patientId: actor.patientId, req });
  return Response.json({ ok: true, photos });
}
