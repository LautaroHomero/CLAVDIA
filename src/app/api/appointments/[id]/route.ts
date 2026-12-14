import { actorFromRequest } from "@/lib/auth/actor";
import { getAppointment } from "@/lib/db/repo";
import {
  changeRequestMessage,
  checkAppointmentAccess,
  checkRescheduleTarget,
  needsSignOff,
  requestChange,
} from "@/lib/domain/appointment-access";
import { cancelAppointment, rescheduleAppointment } from "@/lib/domain/scheduling";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ ok: false, error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });

  const { id } = await ctx.params;
  const appt = await getAppointment(id);
  if (!appt) return Response.json({ ok: false, error: "El turno no existe." }, { status: 404 });

  const access = await checkAppointmentAccess(actor, appt);
  if (!access.ok) return Response.json({ ok: false, error: access.error }, { status: access.status });

  const { newSlotId } = (await req.json().catch(() => ({}))) as { newSlotId?: string };
  const slotId = newSlotId?.trim();
  if (!slotId) return Response.json({ ok: false, error: "Falta el nuevo horario." }, { status: 400 });
  const target = await checkRescheduleTarget(appt, slotId);
  if (!target.ok) return Response.json({ ok: false, error: target.error }, { status: target.status });

  if (await needsSignOff(actor, appt)) {
    const { duplicate } = await requestChange(actor, appt, "reschedule", slotId);
    return Response.json({ ok: true, pending: true, message: changeRequestMessage("reschedule", duplicate) });
  }

  const res = await rescheduleAppointment(appt.id, slotId);
  if (!res.ok) return Response.json(res, { status: 409 });
  return Response.json({
    ok: true,
    pending: false,
    appointmentId: res.appointment.id,
    start: res.appointment.start,
    notices: res.notices,
  });
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ ok: false, error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });

  const { id } = await ctx.params;
  const appt = await getAppointment(id);
  if (!appt) return Response.json({ ok: false, error: "El turno no existe." }, { status: 404 });

  const access = await checkAppointmentAccess(actor, appt);
  if (!access.ok) return Response.json({ ok: false, error: access.error }, { status: access.status });

  if (await needsSignOff(actor, appt)) {
    const { duplicate } = await requestChange(actor, appt, "cancel");
    return Response.json({ ok: true, pending: true, message: changeRequestMessage("cancel", duplicate) });
  }

  const res = await cancelAppointment(appt.id);
  if (!res.ok) return Response.json(res, { status: 409 });
  return Response.json({ ok: true, pending: false, notices: res.notices });
}
