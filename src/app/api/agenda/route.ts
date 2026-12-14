import { actorFromRequest } from "@/lib/auth/actor";
import { checkAppointmentAccess } from "@/lib/domain/appointment-access";
import { appointmentLink } from "@/lib/domain/patient-journey";
import { journeyFlags } from "@/lib/db/journey-repo";
import { buildPatientBriefing } from "@/lib/domain/briefing";
import { todayIso, STALE_APPOINTMENT_MINUTES, isStaleStart, realNowIso, shiftIso } from "@/lib/domain/clock";
import {
  closeStaleAppointments,
  earlierOpeningToday,
  getOrganization,
  getProvider,
  listPatientNotices,
  patientNextAppointment,
  getAppointmentsForPatient,
  patientUpcomingAppointment,
  providerAgenda,
} from "@/lib/db/repo";

/** Live-agenda snapshot for the side panel. Role- and org-aware. */
export async function GET(req: Request) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });

  if (actor.role === "medico" && actor.activeOrg?.providerId) {
    const a = await providerAgenda(actor.activeOrg.providerId, todayIso());
    const target = a.inAttention ?? a.next;
    const briefing = target ? await buildPatientBriefing(target.patientId, actor.activeOrg.id) : null;
    const flags = await journeyFlags([a.next, ...a.upcoming].flatMap((e) => (e ? [e.appointmentId] : [])));
    const withConfirmed = <T extends { appointmentId: string }>(e: T) => ({ ...e, confirmed: flags.get(e.appointmentId)?.confirmed ?? false });
    return Response.json({
      role: "medico",
      organization: actor.activeOrg.name,
      clock: a.clock,
      running: a.running,
      offsetMinutes: a.offsetMinutes,
      attendedToday: a.attendedToday,
      inAttention: a.inAttention ?? null,
      next: a.next ? withConfirmed(a.next) : null,
      upcoming: a.upcoming.map(withConfirmed),
      briefing: briefing?.summary ?? null,
      briefingFor: target?.appointmentId ?? null,
    });
  }

  if (actor.role === "paciente" && actor.patientId) {
    const orgIds = actor.orgs.map((o) => o.id);
    await closeStaleAppointments();
    // Turnos retenidos esperando la seña online (los que vencieron ya los liberó closeStaleAppointments).
    const pendingDeposits = (await getAppointmentsForPatient(actor.patientId, orgIds))
      .filter((x) => x.status === "scheduled" && x.paymentHoldUntil && x.paymentHoldUntil > realNowIso())
      .map((x) => ({ appointmentId: x.id, start: x.start, reason: x.reason, holdUntil: x.paymentHoldUntil! }));
    const todays = await patientNextAppointment(actor.patientId, todayIso(), orgIds);
    // Un turno de hoy que sigue "programado" pero cuya hora ya pasó hace rato no es el turno vigente.
    const appt = todays && !isStaleStart(todays.start) ? todays : undefined;
    // Si el turno de hoy ya pasó sin cerrarse, sus avisos de demora también quedaron viejos.
    const notices = todays && !appt ? [] : (await listPatientNotices(actor.patientId, todayIso())).map((n) => n.message);
    if (!appt) {
      // Sin turno hoy: el próximo de cualquier día (lo usa la app móvil; la web sigue con `hasVisit`).
      const up = await patientUpcomingAppointment(actor.patientId, shiftIso(realNowIso(), -STALE_APPOINTMENT_MINUTES), orgIds);
      const next = up
        ? {
            appointmentId: up.id,
            organizationId: up.organizationId,
            // Link de un toque: confirmar, contarle al médico antes, avisar que no va.
            link: appointmentLink(up),
            start: up.start,
            reason: up.reason,
            provider: (await getProvider(up.providerId))?.name ?? "",
            organization: (await getOrganization(up.organizationId))?.name ?? "",
          }
        : null;
      return Response.json({ role: "paciente", hasVisit: false, next, notices, pendingDeposits });
    }

    const a = await providerAgenda(appt.providerId, todayIso());
    const entry =
      [a.inAttention, a.next, ...a.upcoming].find((e) => e?.appointmentId === appt.id) ?? null;
    const earlier = entry ? await earlierOpeningToday(appt.providerId, todayIso(), entry.estimated) : undefined;
    const org = await getOrganization(appt.organizationId);
    return Response.json({
      role: "paciente",
      hasVisit: true,
      organization: org?.name ?? "",
      provider: a.providerName,
      appointmentId: appt.id,
      reason: appt.reason,
      start: appt.start,
      onTheWay: Boolean(appt.onTheWayAt),
      arrived: Boolean(appt.arrivedAt),
      // Mismas reglas que al cancelar de verdad: si no se puede, la pantalla no lo ofrece.
      canCancel: (await checkAppointmentAccess(actor, appt)).ok,
      scheduled: entry?.scheduled ?? null,
      estimated: entry?.estimated ?? null,
      delayMinutes: entry?.delayMinutes ?? 0,
      running: a.running,
      earlierAt: earlier?.time ?? null,
      inProgress: entry?.status === "in-progress",
      notices,
      pendingDeposits,
    });
  }

  return Response.json({ role: actor.role, unsupported: true });
}
