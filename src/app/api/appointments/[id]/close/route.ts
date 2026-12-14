import { actorFromRequest } from "@/lib/auth/actor";
import { getAppointment, markArrived } from "@/lib/db/repo";
import { realNowIso } from "@/lib/domain/clock";
import { closeAppointment } from "@/lib/domain/scheduling";
import { msg } from "@/lib/domain/messages";

/**
 * Da por terminado un turno: `{ outcome: "completed" | "no-show" }`.
 * Lo puede hacer el médico dueño del turno o recepción del consultorio. El paciente (solo el
 * suyo y cuando ya llegó la hora) puede avisar que no fue, o que ya lo atendieron: eso último
 * lo marca como que vino, y el cierre (que suma a la caja) lo hace el consultorio. Si nadie lo hace, a la hora de empezar
 * se espera 1 h y el sistema lo da por ausente (`closeStaleAppointments`).
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ ok: false, error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });

  const { id } = await ctx.params;
  const appt = await getAppointment(id);
  if (!appt) return Response.json({ ok: false, error: "El turno no existe." }, { status: 404 });

  if (actor.role === "paciente") {
    if (appt.patientId !== actor.patientId) {
      return Response.json({ ok: false, error: "Ese turno no pertenece a tu ficha." }, { status: 403 });
    }
  } else {
    if (appt.organizationId !== actor.activeOrg?.id) {
      return Response.json({ ok: false, error: "Ese turno es de otro consultorio." }, { status: 403 });
    }
    if (actor.role === "medico" && actor.activeOrg?.providerId && appt.providerId !== actor.activeOrg.providerId) {
      return Response.json({ ok: false, error: "Ese turno no es de tu agenda." }, { status: 403 });
    }
  }
  // Un turno que todavía no empezó se cancela o reprograma; no se "termina".
  if (appt.start > realNowIso()) {
    return Response.json({ ok: false, error: "Ese turno todavía no empezó. Podés cancelarlo o reprogramarlo." }, { status: 409 });
  }

  const { outcome } = (await req.json().catch(() => ({}))) as { outcome?: string };
  if (outcome !== "completed" && outcome !== "no-show") {
    return Response.json({ ok: false, error: "Indicá outcome: 'completed' o 'no-show'." }, { status: 400 });
  }

  // El paciente no da por "atendido" su propio turno (eso suma a la caja): su «ya me atendieron»
  // queda como que vino, y el consultorio lo cierra. Así tampoco se lo da por ausente solo.
  if (actor.role === "paciente" && outcome === "completed") {
    if (appt.status !== "scheduled" && appt.status !== "in-progress") {
      return Response.json({ ok: false, error: msg.appointmentNotPending(appt.status) }, { status: 409 });
    }
    await markArrived(id);
    return Response.json({ ok: true, status: appt.status, arrived: true });
  }

  const r = await closeAppointment(id, outcome);
  if (!r.ok) return Response.json({ ok: false, error: r.error }, { status: 409 });
  return Response.json({ ok: true, status: r.appointment.status });
}
