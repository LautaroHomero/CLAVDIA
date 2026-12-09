/**
 * Patient-facing notifications (WhatsApp if configured, else email) around an appointment: booking
 * confirmation, cancellation notice, and the reminder sent by the cron
 * endpoint (`/api/cron/reminders`). Called from `scheduling.ts` — the single
 * place that books/cancels/reschedules — so both the agent tools and the
 * manual REST endpoints trigger the same emails without duplicating logic.
 *
 * Every function here is best-effort and never throws: a notification
 * failure (patient with no email on file, Resend down) must not break the
 * booking/cancel flow it's attached to. Failures are logged for follow-up.
 */
import { getOrganization, getPatient, getProvider } from "@/lib/db/repo";
import { getNotifier, toE164, whatsappCredentialsSet } from "@/lib/notify";
import { sendPushToPatient } from "@/lib/notify/push";
import { linkUrl, signLink } from "@/lib/auth/action-link";
import { minutesUntil } from "@/lib/domain/clock";
import type { Appointment, Organization, Patient, Provider } from "@/lib/domain/types";

export const fmtWhen = (iso: string) =>
  new Date(iso).toLocaleString("es-AR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  });

interface Ctx {
  patient: Patient;
  provider: Provider;
  organization: Organization;
}

/** WhatsApp is used only if the org set its own number, credentials exist and the ficha has a valid phone. */
function whatsappRoute(patient: Patient, organization: Organization): { to: string; from: string } | undefined {
  if (!whatsappCredentialsSet()) return undefined;
  const from = toE164(organization.whatsappFrom);
  const to = toE164(patient.phone);
  return from && to ? { to, from } : undefined;
}

async function loadContext(appointment: Appointment): Promise<Ctx | undefined> {
  const [patient, provider, organization] = await Promise.all([
    getPatient(appointment.patientId),
    getProvider(appointment.providerId),
    getOrganization(appointment.organizationId),
  ]);
  if (!provider || !organization || !patient) return undefined;
  return { patient, provider, organization };
}

async function notifyPatient(
  appointment: Appointment,
  subject: string,
  body: (ctx: Ctx) => string,
  opts: {
    whatsapp?: (ctx: Ctx) => { contentSid?: string; variables: Record<string, string> };
    /** Texto corto para la notificación push (el resto del mensaje se ve en la app). */
    push?: (ctx: Ctx) => { title: string; body: string };
  } = {},
): Promise<void> {
  try {
    const ctx = await loadContext(appointment);
    if (!ctx) return; // no way to reach the patient, or provider/org missing — nothing to send
    // 1) Push a la web instalada del paciente: gratis y lo primero que ve. Si llegó, listo.
    if (opts.push) {
      const p = opts.push(ctx);
      const n = await sendPushToPatient(appointment.patientId, { ...p, url: "/", tag: `turno-${appointment.id}` });
      if (n > 0) return;
    }
    // WhatsApp solo para lo que lo pide explícitamente (hoy: recordatorios), desde el
    // número propio del consultorio; todo lo demás va por mail.
    const wa = opts.whatsapp ? whatsappRoute(ctx.patient, ctx.organization) : undefined;
    if (wa && opts.whatsapp) {
      const t = opts.whatsapp(ctx);
      await getNotifier().send({
        channel: "whatsapp",
        ...wa,
        body: `*${subject}*\n\n${body(ctx)}`,
        template: t.contentSid ? { contentSid: t.contentSid, variables: t.variables } : undefined,
      });
    } else if (ctx.patient.email?.trim()) {
      await getNotifier().send({ channel: "email", to: ctx.patient.email, subject, body: body(ctx) });
    }
  } catch (err) {
    console.error(`[notify] no se pudo notificar el turno ${appointment.id}:`, err);
  }
}

const whenShort = (iso: string) =>
  new Date(iso).toLocaleString("es-AR", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

const whereLine = (organization: Organization) =>
  `Consultorio: ${organization.name}${organization.address ? ` (${organization.address})` : ""}`;

export async function notifyAppointmentBooked(appointment: Appointment): Promise<void> {
  await notifyPatient(appointment, "Turno confirmado — Klavdia", ({ patient, provider, organization }) =>
    `Hola ${patient.fullName}, tu turno quedó confirmado.\n\n` +
      `Fecha y hora: ${fmtWhen(appointment.start)}\n` +
      `Profesional: ${provider.name}${provider.specialty ? ` (${provider.specialty})` : ""}\n` +
      `${whereLine(organization)}\n` +
      `Motivo: ${appointment.reason}\n\n` +
      `Si necesitás cancelarlo o reprogramarlo, hacelo con la mayor antelación posible.`,
    {
      push: ({ provider }) => ({
        title: "Turno confirmado",
        body: `${whenShort(appointment.start)} con ${provider.name}.`,
      }),
    },
  );
}

export async function notifyAppointmentCancelled(appointment: Appointment): Promise<void> {
  await notifyPatient(appointment, "Turno cancelado — Klavdia", ({ patient, provider, organization }) =>
    `Hola ${patient.fullName}, te confirmamos que cancelamos tu turno.\n\n` +
      `Fecha y hora: ${fmtWhen(appointment.start)}\n` +
      `Profesional: ${provider.name}\n` +
      `${whereLine(organization)}\n\n` +
      `Si fue un error o querés reprogramar, escribinos o sacá un turno nuevo cuando quieras.`,
    {
      push: ({ provider }) => ({
        title: "Turno cancelado",
        body: `Se canceló tu turno del ${whenShort(appointment.start)} con ${provider.name}.`,
      }),
    },
  );
}

export async function notifyAppointmentRescheduled(previous: Appointment, appointment: Appointment): Promise<void> {
  await notifyPatient(appointment, "Turno reprogramado — Klavdia", ({ patient, provider, organization }) =>
    `Hola ${patient.fullName}, tu turno cambió de horario.\n\n` +
      `Antes: ${fmtWhen(previous.start)}\n` +
      `Ahora: ${fmtWhen(appointment.start)}\n` +
      `Profesional: ${provider.name}${provider.specialty ? ` (${provider.specialty})` : ""}\n` +
      `${whereLine(organization)}\n` +
      `Motivo: ${appointment.reason}\n\n` +
      `Si el nuevo horario no te sirve, escribinos o reprogramalo desde la app.`,
    {
      push: ({ provider }) => ({
        title: "Turno reprogramado",
        body: `Ahora es el ${whenShort(appointment.start)} con ${provider.name}.`,
      }),
    },
  );
}

/**
 * Las acciones del recordatorio. Con APP_URL, un link de un toque para confirmar, avisar que no va
 * (libera el horario para la lista de espera) o contarle al profesional cómo está antes de ir.
 */
function reminderActions(appointment: Appointment): string {
  if (!process.env.APP_URL) return "Si no podés asistir, cancelalo o reprogramalo para liberar el horario.";
  const link = linkUrl(
    signLink({ k: "turno", a: appointment.id, exp: Date.now() + Math.max(60, minutesUntil(appointment.start) + 120) * 60_000 }),
  );
  return (
    `Confirmá tu asistencia, avisá si no podés ir o contale a tu profesional cómo estás antes de la consulta:\n${link}\n\n` +
    `Si no podés ir, avisá: el horario se le ofrece a otro paciente que lo está esperando.`
  );
}

export async function notifyAppointmentReminder(appointment: Appointment): Promise<void> {
  await notifyPatient(appointment, "Recordatorio de turno — Klavdia", ({ patient, provider, organization }) =>
    `Hola ${patient.fullName}, te recordamos tu turno.\n\n` +
      `Fecha y hora: ${fmtWhen(appointment.start)}\n` +
      `Profesional: ${provider.name}${provider.specialty ? ` (${provider.specialty})` : ""}\n` +
      `${whereLine(organization)}\n` +
      `Motivo: ${appointment.reason}\n\n` +
      reminderActions(appointment),
    {
      push: ({ provider }) => ({
        title: "Recordatorio de turno",
        body: `Tenés turno el ${whenShort(appointment.start)} con ${provider.name}.`,
      }),
      // Plantilla de Meta (utility) con variables {{1}} nombre, {{2}} fecha y hora, {{3}} profesional, {{4}} consultorio.
      whatsapp: ({ patient, provider, organization }) => ({
        contentSid: process.env.TWILIO_WA_REMINDER_CONTENT_SID?.trim() || undefined,
        variables: {
          "1": patient.fullName,
          "2": fmtWhen(appointment.start),
          "3": provider.name,
          "4": organization.name,
        },
      }),
    },
  );
}

/**
 * Aviso extra el mismo día, solo para quien suele faltar y todavía no confirmó: "hoy tenés turno,
 * ¿venís?". Con un toque confirma o libera el horario para la lista de espera.
 */
export async function notifyAppointmentNudge(appointment: Appointment): Promise<void> {
  await notifyPatient(appointment, "Hoy tenés turno — Klavdia", ({ patient, provider, organization }) =>
    `Hola ${patient.fullName}, hoy tenés turno a las ${appointment.start.slice(11, 16)} con ${provider.name}.\n` +
      `${whereLine(organization)}\n\n` +
      reminderActions(appointment),
    {
      push: ({ provider }) => ({
        title: "Hoy tenés turno",
        body: `A las ${appointment.start.slice(11, 16)} con ${provider.name}. ¿Venís? Tocá para confirmar.`,
      }),
    },
  );
}
