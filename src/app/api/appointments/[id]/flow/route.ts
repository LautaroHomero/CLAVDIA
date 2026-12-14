import { actorFromRequest } from "@/lib/auth/actor";
import { audit } from "@/lib/audit";
import { getAppointment } from "@/lib/db/repo";
import { flowState, moveAppointmentFlow, type FlowTarget } from "@/lib/domain/scheduling";

const TARGETS: FlowTarget[] = ["waiting", "in-progress", "completed", "left", "no-show", "cancelled", "scheduled"];

/**
 * Recepción (o el médico dueño del turno) mueve un turno por el flujo del día:
 * `{ to: "waiting" | "in-progress" | "completed" | "left" | "no-show" | "cancelled" | "scheduled" }`.
 * Las transiciones válidas las define `allowedFlow` (scheduling.ts). El paciente no pasa por acá.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ ok: false, error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  if (actor.role === "paciente") {
    return Response.json({ ok: false, error: "Esto lo maneja el consultorio." }, { status: 403 });
  }

  const { id } = await ctx.params;
  const appt = await getAppointment(id);
  if (!appt) return Response.json({ ok: false, error: "El turno no existe." }, { status: 404 });
  if (appt.organizationId !== actor.activeOrg?.id) {
    return Response.json({ ok: false, error: "Ese turno es de otro consultorio." }, { status: 403 });
  }
  if (actor.role === "medico" && actor.activeOrg?.providerId !== appt.providerId) {
    return Response.json({ ok: false, error: "Ese turno no es de tu agenda." }, { status: 403 });
  }

  const { to } = (await req.json().catch(() => ({}))) as { to?: string };
  if (!to || !TARGETS.includes(to as FlowTarget)) {
    return Response.json({ ok: false, error: "Indicá el estado al que pasa." }, { status: 400 });
  }

  const from = flowState(appt);
  const r = await moveAppointmentFlow(id, to as FlowTarget);
  if (!r.ok) return Response.json({ ok: false, error: r.error }, { status: 409 });

  await audit({
    action: "appointment.flow",
    actor,
    resourceType: "appointment",
    resourceId: id,
    patientId: appt.patientId,
    detail: `${from}->${to}`,
    req,
  });
  return Response.json({ ok: true, state: flowState(r.appointment) });
}
