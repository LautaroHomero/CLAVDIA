import { readFileSync } from "node:fs";
import { join } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import {
  createConsultation,
  createLabOrder,
  createPrescriptionRequest,
  draftConsultationForAppointment,
  finishAttention,
  markAttentionEnded,
  firstOpenSlotFrom,
  getAppointment,
  getConsultation,
  getOrganization,
  getPatient,
  getProvider,
  markConsultationSigned,
  patientInOrg,
  recordWalkInAttention,
  todaysAppointmentFor,
  recordPatientMessage,
  saveConsultationDraft,
  startAttention,
  type ClinicalNote,
  type ConsultationRow,
  type TranscriptSegment,
} from "@/lib/db/repo";
import { getNotifier } from "@/lib/notify";
import type { Actor } from "./types";
import { localIsoOf, todayIso, realNowIso } from "./clock";
import { bookAppointment, refreshWaitingNotices } from "./scheduling";

/*
 * Consulta con dictado: la conversación se transcribe en el navegador, acá el
 * modelo la ordena en nota + acciones PROPUESTAS, y nada se ejecuta hasta que
 * el/la profesional firma. El criterio del modelo vive en `scribe.md`.
 *
 * Autorización: solo el/la profesional dueño/a de la consulta (rol médico, su
 * propio provider en la organización activa). Se chequea en `ownConsultation`.
 */

const SCRIBE_MODEL = process.env.SCRIBE_MODEL ?? "claude-opus-5-5";

export type Proposal =
  | {
      id: string;
      kind: "rx";
      title: string;
      detail: string;
      medication: string;
      dose: string;
      quantity?: string;
      instructions?: string;
    }
  | { id: string; kind: "lab"; title: string; detail: string; tests: string[]; indication: string }
  | {
      id: string;
      kind: "turno";
      title: string;
      detail: string;
      slotId: string | null;
      start?: string;
      reason: string;
    }
  | { id: string; kind: "msg"; title: string; detail: string; body: string };

export type Result<T> = ({ ok: true } & T) | { ok: false; error: string; status: number };

function ageFrom(dob: string): number {
  const b = new Date(`${dob}T00:00:00`);
  const n = new Date(`${todayIso()}T00:00:00`);
  let a = n.getFullYear() - b.getFullYear();
  if (n.getMonth() < b.getMonth() || (n.getMonth() === b.getMonth() && n.getDate() < b.getDate())) a--;
  return a;
}

const fmtStart = (iso: string) =>
  new Date(iso).toLocaleString("es-AR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  });

async function header(c: ConsultationRow) {
  const [patient, provider, appt] = await Promise.all([
    getPatient(c.patientId),
    getProvider(c.providerId),
    c.appointmentId ? getAppointment(c.appointmentId) : Promise.resolve(undefined),
  ]);
  return {
    patient: patient && {
      id: patient.id,
      fullName: patient.fullName,
      age: ageFrom(patient.dateOfBirth),
      coverage: patient.coverage,
      allergies: patient.allergies,
      conditions: patient.activeConditions,
      medications: patient.medications.map((m) => `${m.name} ${m.dose}`),
    },
    provider: provider && { name: provider.name, specialty: provider.specialty, room: provider.roomLabel },
    appointment: appt && { id: appt.id, time: appt.start.slice(11, 16), reason: appt.reason, status: appt.status },
  };
}

export async function consultationView(c: ConsultationRow) {
  return { consultation: c, ...(await header(c)) };
}

/** Solo el/la profesional dueño/a de la consulta puede verla o tocarla. */
export async function ownConsultation(actor: Actor, id: string): Promise<Result<{ c: ConsultationRow }>> {
  if (actor.role !== "medico" || !actor.activeOrg?.providerId)
    return { ok: false, error: "Solo el/la profesional puede usar la consulta.", status: 403 };
  const c = await getConsultation(id);
  if (!c || c.providerId !== actor.activeOrg.providerId || c.organizationId !== actor.activeOrg.id)
    return { ok: false, error: "Consulta no encontrada.", status: 404 };
  return { ok: true, c };
}

/**
 * Abre (o retoma) la consulta de un turno del médico. Si el turno estaba
 * agendado, registra el inicio de la atención y reacomoda los avisos de demora
 * — lo mismo que `startAttention` por chat.
 */
export async function openConsultation(
  actor: Actor,
  args: { appointmentId?: string; patientId?: string },
): Promise<Result<{ c: ConsultationRow }>> {
  const org = actor.activeOrg;
  if (actor.role !== "medico" || !org?.providerId)
    return { ok: false, error: "Solo el/la profesional puede abrir una consulta.", status: 403 };

  if (args.appointmentId) {
    const a = await getAppointment(args.appointmentId);
    if (!a || a.providerId !== org.providerId || a.organizationId !== org.id)
      return { ok: false, error: "Ese turno no es de tu agenda.", status: 404 };
    if (a.status === "cancelled") return { ok: false, error: "Ese turno está cancelado.", status: 409 };
    const existing = await draftConsultationForAppointment(a.id);
    if (existing && existing.status === "draft") return { ok: true, c: existing };
    if (a.status === "scheduled") {
      await startAttention(a.id);
      await refreshWaitingNotices(a.organizationId, a.providerId);
    }
    const c = await createConsultation({
      organizationId: org.id,
      providerId: org.providerId,
      patientId: a.patientId,
      appointmentId: a.id,
      createdBy: actor.name,
    });
    return { ok: true, c };
  }

  if (args.patientId) {
    if (!(await patientInOrg(args.patientId, org.id)))
      return { ok: false, error: "Ese paciente no está en este consultorio.", status: 404 };
    // Si tiene turno hoy con este profesional, la consulta va sobre ese turno.
    const today = await todaysAppointmentFor(org.providerId, args.patientId, todayIso());
    if (today) return openConsultation(actor, { appointmentId: today.id });
    const c = await createConsultation({
      organizationId: org.id,
      providerId: org.providerId,
      patientId: args.patientId,
      createdBy: actor.name,
    });
    return { ok: true, c };
  }

  return { ok: false, error: "Indicá el turno o el paciente.", status: 400 };
}

// ---------------------------------------------------------------------------
// Redacción (modelo)
// ---------------------------------------------------------------------------

const ScribeSchema = z.object({
  speakers: z.array(z.enum(["medico", "paciente"])),
  note: z.object({
    motivo: z.string(),
    subjetivo: z.string(),
    examen: z.string(),
    plan: z.string(),
  }),
  prescriptions: z.array(
    z.object({
      medication: z.string(),
      dose: z.string(),
      quantity: z.string().nullable(),
      instructions: z.string().nullable(),
    }),
  ),
  labOrder: z.object({ tests: z.array(z.string()), indication: z.string() }).nullable(),
  followUp: z.object({ inDays: z.number().int(), reason: z.string() }).nullable(),
  patientSummary: z.string().nullable(),
});

function scribeInstructions(): string {
  return readFileSync(join(process.cwd(), "src/lib/agent/scribe.md"), "utf8");
}

const addDays = (date: string, n: number) => {
  const d = new Date(`${date}T12:00:00`);
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Fragmento dictado + lo que el navegador midió de la voz (pistas para saber quién habló). */
export interface ScribeSegment {
  text: string;
  /** Silencio previo, en ms. */
  gapMs?: number;
  /** Tono fundamental medio de la frase, en Hz. */
  pitchHz?: number;
}

export async function draftNote(
  c: ConsultationRow,
  segments: ScribeSegment[],
  durationSeconds: number,
): Promise<Result<{ transcript: TranscriptSegment[]; note: ClinicalNote; proposals: Proposal[]; notice?: string }>> {
  if (c.status !== "draft") return { ok: false, error: "La consulta ya está firmada.", status: 409 };
  const clean = segments.map((s) => ({ ...s, text: s.text.trim() })).filter((s) => s.text).slice(0, 600);
  if (!clean.length) return { ok: false, error: "No hay transcripción.", status: 400 };

  // Terminó de hablar con el paciente: queda registrado el fin REAL de la consulta (tiempo medido).
  if (c.appointmentId) await markAttentionEnded(c.appointmentId).catch(() => {});

  const patient = await getPatient(c.patientId);
  const ficha = patient
    ? `Paciente: ${patient.fullName}, ${ageFrom(patient.dateOfBirth)} años, ${patient.coverage}.\n` +
      `Alergias: ${patient.allergies.join(", ") || "no registra"}.\n` +
      `Antecedentes: ${patient.activeConditions.join(", ") || "no registra"}.\n` +
      `Medicación crónica: ${patient.medications.filter((m) => m.chronic).map((m) => `${m.name} ${m.dose}`).join("; ") || "no registra"}.`
    : "";

  // Sin IA (clave inválida, sin red, sin crédito, el modelo declina): la consulta no se pierde.
  // Queda la transcripción y una nota con lo dictado para que el médico la complete a mano.
  const withoutAI = async (reason: string) => {
    let who: "medico" | "paciente" = "medico";
    const transcript: TranscriptSegment[] = clean.map((seg, i) => {
      if (i > 0 && (seg.gapMs ?? 0) >= 1500) who = who === "medico" ? "paciente" : "medico"; // una pausa larga suele ser cambio de voz
      return { speaker: who, text: seg.text };
    });
    const note: ClinicalNote = { motivo: "", subjetivo: clean.map((s) => s.text).join(" "), examen: "", plan: "" };
    await saveConsultationDraft(c.id, { transcript, note, proposals: [], durationSeconds });
    return {
      ok: true as const,
      transcript,
      note,
      proposals: [] as Proposal[],
      notice: `${reason} Dejé lo dictado en la nota para que la completes a mano; no hay recetas ni órdenes sugeridas.`,
    };
  };

  let out: z.infer<typeof ScribeSchema>;
  try {
    const res = await new Anthropic().beta.messages.parse({
      model: SCRIBE_MODEL,
      max_tokens: 16000,
      // Si el modelo declina por política, el servidor reintenta con otro modelo.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: scribeInstructions(),
      messages: [
        {
          role: "user",
          content:
            `## Ficha\n${ficha}\n\n## Transcripción (${clean.length} segmentos)\n` +
            clean
              .map((s, i) => {
                const hints = [
                  s.gapMs !== undefined ? `pausa previa ${(s.gapMs / 1000).toFixed(1)} s` : "",
                  s.pitchHz ? `tono ${Math.round(s.pitchHz)} Hz` : "",
                ].filter(Boolean);
                return `[${i + 1}]${hints.length ? ` (${hints.join(" · ")})` : ""} ${s.text}`;
              })
              .join("\n"),
        },
      ],
      output_config: { effort: "medium", format: betaZodOutputFormat(ScribeSchema) },
    });
    if (res.stop_reason === "refusal" || !res.parsed_output) {
      return withoutAI("La IA no pudo redactar la nota con esta transcripción.");
    }
    out = res.parsed_output;
  } catch (err) {
    console.error("[consulta] scribe error:", err instanceof Anthropic.APIError ? `${err.status} ${err.message}` : err);
    return withoutAI(
      err instanceof Anthropic.APIError && err.status === 401
        ? "La IA no está disponible (la clave ANTHROPIC_API_KEY no es válida)."
        : "La IA no está disponible en este momento.",
    );
  }

  const transcript: TranscriptSegment[] = clean.map((seg, i) => ({ speaker: out.speakers[i] ?? "?", text: seg.text }));
  const patientName = patient?.fullName.split(/\s+/)[0] ?? "el paciente";
  const proposals: Proposal[] = [];

  out.prescriptions.forEach((p, i) => {
    proposals.push({
      id: `rx${i}`,
      kind: "rx",
      title: `Receta · ${p.medication}${p.dose ? ` ${p.dose}` : ""}`,
      detail: [p.quantity, p.instructions, patient?.coverage].filter(Boolean).join(" · ") || "Completar posología",
      medication: p.medication,
      dose: p.dose,
      quantity: p.quantity ?? undefined,
      instructions: p.instructions ?? undefined,
    });
  });
  if (out.labOrder?.tests.length) {
    proposals.push({
      id: "lab",
      kind: "lab",
      title: "Orden de laboratorio",
      detail: out.labOrder.tests.join(", "),
      tests: out.labOrder.tests,
      indication: out.labOrder.indication,
    });
  }
  if (out.followUp) {
    const target = addDays(todayIso(), Math.max(1, out.followUp.inDays));
    const slot = await firstOpenSlotFrom(c.organizationId, c.providerId, target);
    const provider = await getProvider(c.providerId);
    proposals.push({
      id: "turno",
      kind: "turno",
      title: "Turno de control",
      detail: slot
        ? `${fmtStart(slot.start)} · ${provider?.name ?? ""}`
        : `Sin horarios libres desde el ${target} — agendalo a mano`,
      slotId: slot?.id ?? null,
      start: slot?.start,
      reason: out.followUp.reason || "Control",
    });
  }
  if (out.patientSummary) {
    proposals.push({
      id: "msg",
      kind: "msg",
      title: "Resumen al paciente",
      detail: `Indicaciones en lenguaje simple para ${patientName}`,
      body: out.patientSummary,
    });
  }

  await saveConsultationDraft(c.id, { transcript, note: out.note, proposals, durationSeconds });
  return { ok: true, transcript, note: out.note, proposals };
}

// ---------------------------------------------------------------------------
// Firma: recién acá se ejecutan las acciones elegidas.
// ---------------------------------------------------------------------------

export async function signConsultation(
  actor: Actor,
  c: ConsultationRow,
  args: { note: ClinicalNote; selected: string[] },
): Promise<Result<{ done: string[]; failed: string[] }>> {
  if (c.status !== "draft") return { ok: false, error: "La consulta ya está firmada.", status: 409 };
  if (!c.note) return { ok: false, error: "Primero hay que redactar la nota.", status: 409 };

  const proposals = c.proposals as Proposal[];
  const chosen = proposals.filter((p) => args.selected.includes(p.id));
  const done: string[] = ["Nota guardada en el expediente"];
  const failed: string[] = [];
  const patient = await getPatient(c.patientId);

  for (const p of chosen) {
    if (p.kind === "rx") {
      const req = await createPrescriptionRequest({
        organizationId: c.organizationId,
        patientId: c.patientId,
        medication: [p.medication, p.dose, p.quantity].filter(Boolean).join(" · "),
        decision: "approved",
        decidedBy: actor.name,
        note: p.instructions,
      });
      done.push(`Receta ${req.id} emitida · ${p.medication}`);
    } else if (p.kind === "lab") {
      const o = await createLabOrder({
        organizationId: c.organizationId,
        patientId: c.patientId,
        providerId: c.providerId,
        consultationId: c.id,
        tests: p.tests,
        indication: p.indication,
      });
      done.push(`Orden de laboratorio ${o.id} emitida`);
    } else if (p.kind === "turno") {
      if (!p.slotId) {
        failed.push("Turno de control: no había horario libre, agendalo a mano");
        continue;
      }
      const r = await bookAppointment({
        organizationId: c.organizationId,
        patientId: c.patientId,
        slotId: p.slotId,
        reason: p.reason,
      });
      if (r.ok) done.push(`Turno reservado · ${fmtStart(r.appointment.start)}`);
      else failed.push(`Turno de control: ${r.error}`);
    } else if (p.kind === "msg") {
      await recordPatientMessage(c.organizationId, c.patientId, p.body);
      if (patient?.email) {
        const org = await getOrganization(c.organizationId);
        await getNotifier().send({
          channel: "email",
          to: patient.email,
          subject: `Indicaciones de tu consulta — ${org?.name ?? "Klavdia"}`,
          body: `Hola ${patient.fullName}:\n\n${p.body}\n\n${actor.name}`,
        });
      }
      done.push(`Resumen enviado a ${patient?.fullName ?? "el paciente"}`);
    }
  }

  await markConsultationSigned(c.id, { note: args.note, executed: [...done, ...failed], signedBy: actor.name });

  // Cierra la atención para que cuente en la agenda del día y en la caja:
  // con turno, lo cierra (avanza el reloj y reavisa a los que esperan); sin
  // turno, registra la atención como sobreturno ya atendido.
  if (c.appointmentId) {
    const a = await getAppointment(c.appointmentId);
    if (a?.status === "in-progress" || a?.status === "scheduled") {
      const minutes = c.durationSeconds > 0 ? Math.ceil(c.durationSeconds / 60) : undefined;
      await finishAttention(a.id, minutes);
      await refreshWaitingNotices(a.organizationId, a.providerId);
      done.push("Atención cerrada en la agenda");
    }
  } else {
    const startedAt = localIsoOf(c.createdAt);
    const endedAt = realNowIso();
    await recordWalkInAttention({
      organizationId: c.organizationId,
      providerId: c.providerId,
      patientId: c.patientId,
      reason: args.note.motivo.split(/[.\n]/)[0].slice(0, 80) || "Consulta",
      startedAt: startedAt < endedAt ? startedAt : endedAt,
      endedAt,
    });
    done.push("Atención registrada en la agenda (sin turno)");
  }
  return { ok: true, done, failed };
}
