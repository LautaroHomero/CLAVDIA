import { audit } from "@/lib/audit";
import { actorFromRequest } from "@/lib/auth/actor";
import { consultationView, openConsultation } from "@/lib/domain/consultation";

/** Abre (o retoma) la consulta de un turno — solo el/la profesional de ese turno. */
export async function POST(req: Request) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { appointmentId?: string; patientId?: string };
  const r = await openConsultation(actor, body);
  if (!r.ok) return Response.json({ error: r.error }, { status: r.status });
  await audit({ action: "consultation.open", actor, resourceType: "consultation", resourceId: r.c.id, patientId: r.c.patientId, req });
  return Response.json(await consultationView(r.c));
}
