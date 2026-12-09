import { authorizedCronRequest } from "@/lib/auth/cron";
import { appointmentsNeedingReminder, getAppointment, markReminderSent } from "@/lib/db/repo";
import { notifyAppointmentNudge, notifyAppointmentReminder } from "@/lib/domain/appointment-notifications";
import { localIsoOf, todayIso } from "@/lib/domain/clock";
import { markNudgeSent, noShowCounts, unconfirmedToday } from "@/lib/db/journey-repo";
import { atNoShowRisk } from "@/lib/domain/agenda-insights";

// Always recompute the window at request time — never cache/prerender this.
export const dynamic = "force-dynamic";

/** How far ahead of a turno's start we consider it "due" for a reminder. */
// 36 h con el cron diario de las 9: así todo turno de mañana recibe el aviso el día anterior.
// (Un turno reservado con menos de 24 h ya recibe la confirmación al reservarlo.)
const REMINDER_LEAD_HOURS = 36;


/**
 * Turno reminders, meant to be hit periodically by an external cron (see
 * README §8 "Recordatorios de turno"). Finds scheduled appointments starting
 * within the next `REMINDER_LEAD_HOURS` hours that don't have a reminder
 * sent yet (`reminder_sent_at`), sends the email, and marks them — so it's
 * safe to call this as often as the cron is configured to run without
 * sending duplicates, whatever the cadence.
 */
export async function GET(req: Request) {
  if (!process.env.CRON_SECRET) {
    console.warn("[cron/reminders] CRON_SECRET no configurado: el endpoint queda sin protección por secreto.");
  }
  if (!authorizedCronRequest(req)) {
    return Response.json({ ok: false, error: "No autorizado." }, { status: 401 });
  }

  const now = new Date();
  const windowEnd = new Date(now.getTime() + REMINDER_LEAD_HOURS * 3_600_000);
  const due = await appointmentsNeedingReminder(localIsoOf(now), localIsoOf(windowEnd));

  for (const appointment of due) {
    await notifyAppointmentReminder(appointment);
    await markReminderSent(appointment.id);
  }

  // Aviso extra el mismo día para quien suele faltar y no confirmó (desde dentro de 1 h).
  const nudged = await sameDayNudges(now);

  return Response.json({ ok: true, processed: due.length, nudged });
}

async function sameDayNudges(now: Date): Promise<number> {
  const candidates = await unconfirmedToday(todayIso(), localIsoOf(new Date(now.getTime() + 60 * 60_000)));
  const yearAgo = new Date(now.getTime() - 365 * 86_400_000).toISOString().slice(0, 10);
  let sent = 0;
  for (const orgId of new Set(candidates.map((c) => c.organizationId))) {
    const ofOrg = candidates.filter((c) => c.organizationId === orgId);
    const counts = await noShowCounts(orgId, ofOrg.map((c) => c.patientId), yearAgo);
    for (const c of ofOrg) {
      if (!atNoShowRisk(counts.get(c.patientId) ?? { noShows: 0, closed: 0 })) continue;
      const appt = await getAppointment(c.id);
      if (!appt) continue;
      await notifyAppointmentNudge(appt);
      await markNudgeSent(c.id);
      sent++;
    }
  }
  return sent;
}
