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
  claimConsultationForSigning,
  addMedication,
  listMedications,
  createReferral,
  getLabResultsForPatient,
  listSharedConsultationsForPatient,
  listSignedConsultationsForPatient,
  removeMedication,
  updatePatient,
} from "@/lib/db/repo";
import { linkAppointmentToConsultation } from "@/lib/db/records-repo";
import { evidenceForPrompt, loadSpecialtyPack, resolveCitations, retrieveEvidence } from "@/lib/evidence";
import { getNotifier } from "@/lib/notify";
import { getJourney, INTAKE_FIELDS, type Intake } from "@/lib/db/journey-repo";
import { sttConfigured } from "@/lib/stt";
import { norm, prescriptionAlerts, type RxAlert } from "./rx-safety";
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

/*
 * Costo y velocidad: la nota y las sugerencias salen de UNA sola llamada al modelo más barato que
 * pasa la prueba de calidad (Haiku 5.5, ~USD 0,002 por consulta, segundos de espera). Si esa llamada
 * falla, declina o devuelve algo incompleto, se rehace UNA vez con un modelo más capaz: solo esa
 * consulta cuesta más. Ver el análisis de costos en docs (Claude Doc "costo de IA").
 */
const SCRIBE_MODEL = process.env.SCRIBE_MODEL ?? "claude-haiku-5-5";
const SCRIBE_FALLBACK_MODEL = process.env.SCRIBE_FALLBACK_MODEL ?? "claude-sonnet-5-5";
const SCRIBE_EFFORT = (process.env.SCRIBE_EFFORT ?? "low") as "low" | "medium" | "high";
/** Haiku no tiene fallback del lado del servidor; Opus/Sonnet 5.5 sí. */
const hasServerFallback = (model: string) => !model.startsWith("claude-haiku");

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
      /** Alergias / interacciones detectadas sin IA (rx-safety.ts). Para emitirla hay que reconocerlas. */
      alerts?: RxAlert[];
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
  | { id: string; kind: "msg"; title: string; detail: string; body: string }
  | { id: string; kind: "ficha"; title: string; detail: string; changes: FichaChange[] }
  | {
      id: string;
      kind: "deriv";
      title: string;
      detail: string;
      specialty: string;
      reason: string;
      urgency: "normal" | "preferente" | "urgente";
      /** Resumen para el colega que recibe al paciente (no lo ve el paciente). */
      summary: string;
    };

/** Un cambio a la ficha que surgió en la consulta (lo que se dijo, no lo que se infiere). */
export type FichaChange =
  | { type: "alergia" | "antecedente"; value: string }
  | { type: "medicacion_alta"; value: string; dose: string }
  | { type: "medicacion_baja"; value: string };

const FICHA_LABEL: Record<FichaChange["type"], string> = {
  alergia: "Alergia",
  antecedente: "Antecedente",
  medicacion_alta: "Empieza",
  medicacion_baja: "Deja",
};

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
  // "server": se graba audio y se transcribe con voces separadas; "browser": dictado del navegador.
  const [head, history, journey] = await Promise.all([
    header(c),
    patientHistory(c),
    c.appointmentId ? getJourney(c.appointmentId) : Promise.resolve(undefined),
  ]);
  return {
    consultation: c,
    stt: sttConfigured() ? ("server" as const) : ("browser" as const),
    ...head,
    history,
    /** Lo que el paciente contó antes de venir (pre-consulta), si lo completó. */
    intake: journey?.intake ?? null,
  };
}

const INTAKE_LABEL: Record<keyof Intake, string> = {
  motivo: "Por qué viene",
  sintomas: "Qué siente",
  desde: "Desde cuándo",
  medicacion: "Qué toma",
  estudios: "Estudios",
  preguntas: "Quiere preguntar",
};

function intakeForScribe(i: Intake | undefined): string {
  if (!i) return "No completó la pre-consulta.";
  return INTAKE_FIELDS.filter((k) => i[k]).map((k) => `- ${INTAKE_LABEL[k]}: ${i[k]}`).join("\n");
}

export interface HistoryItem {
  date: string;
  /** "Dr/a. X · Cardiología" (+ consultorio si es de otro). */
  who: string;
  /** true = de otro consultorio, compartida por el paciente. */
  shared: boolean;
  motivo: string;
  diagnostico: string;
  plan: string;
}

/**
 * Lo que el profesional necesita saber antes de escuchar: sus consultas anteriores con este
 * paciente, las de otros consultorios si el paciente lo habilitó, y los estudios. Sin IA.
 */
async function patientHistory(c: ConsultationRow): Promise<{ visits: HistoryItem[]; labs: { date: string; panel: string; summary: string; reviewed: boolean }[] }> {
  const [own, shared, labs, provider] = await Promise.all([
    listSignedConsultationsForPatient(c.patientId, c.organizationId, c.providerId),
    listSharedConsultationsForPatient(c.patientId, c.organizationId, 5),
    getLabResultsForPatient(c.patientId, c.organizationId),
    getProvider(c.providerId),
  ]);
  const item = (x: ConsultationRow, who: string, isShared: boolean): HistoryItem => ({
    date: (x.signedAt ?? x.createdAt).slice(0, 10),
    who,
    shared: isShared,
    motivo: x.note?.motivo ?? "",
    diagnostico: x.note?.diagnostico ?? "",
    plan: x.note?.plan ?? "",
  });
  const visits = [
    ...own.filter((x) => x.id !== c.id).slice(0, 5).map((x) => item(x, provider ? `${provider.name} · ${provider.specialty}` : "", false)),
    ...shared.map((x) => item(x, `${x.providerName} · ${x.providerSpecialty} · ${x.organizationName}`, true)),
  ].sort((a, b) => (a.date < b.date ? 1 : -1));
  return {
    visits,
    labs: labs.slice(0, 5).map((l) => ({ date: l.date, panel: l.panel, summary: l.summary, reviewed: l.status !== "pending-review" })),
  };
}

function historyForScribe(h: Awaited<ReturnType<typeof patientHistory>>): string {
  if (!h.visits.length && !h.labs.length) return "Sin consultas ni estudios anteriores registrados.";
  return [
    ...h.visits.map(
      (v) =>
        `- ${v.date} (${v.who}${v.shared ? ", otro consultorio" : ""}): motivo: ${v.motivo || "—"}; ` +
        `diagnóstico: ${v.diagnostico || "—"}; plan: ${v.plan || "—"}`,
    ),
    ...h.labs.map((l) => `- Estudio ${l.date} · ${l.panel}${l.reviewed ? `: ${l.summary}` : " (pendiente de revisión)"}`),
  ].join("\n");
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
    antecedentes: z.string(),
    examen: z.string(),
    diagnostico: z.string(),
    plan: z.string(),
  }),
  considerar: z.array(z.string()),
  sugerencias: z.array(
    z.object({
      tipo: z.enum(["diagnostico", "pregunta", "estudio", "interconsulta"]),
      texto: z.string(),
      fundamento: z.string(),
      /** Ids de los fragmentos de "Evidencia disponible" que respaldan la idea; [] si no se apoya en ninguno. */
      evidencia: z.array(z.string()),
    }),
  ),
  fichaUpdates: z.array(
    z.object({
      type: z.enum(["alergia", "antecedente", "medicacion_alta", "medicacion_baja"]),
      value: z.string(),
      dose: z.string().nullable(),
    }),
  ),
  referrals: z.array(
    z.object({
      specialty: z.string(),
      reason: z.string(),
      urgency: z.enum(["normal", "preferente", "urgente"]),
      summary: z.string(),
    }),
  ),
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

function scribeInstructions(specialtyPack?: string | null): string {
  const base = readFileSync(join(process.cwd(), "src/lib/agent/scribe.md"), "utf8");
  return specialtyPack ? `${base}\n\n${specialtyPack}` : base;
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
  /** Voz según la diarización del servidor ("b3-1"): solo comparable dentro del mismo tramo "b3". */
  voice?: string;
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
      const prev = clean[i - 1];
      // Con voces del servidor: cambia de hablante cuando cambia la voz dentro del tramo. Sin eso, una pausa larga.
      const changed = prev?.voice && seg.voice ? prev.voice !== seg.voice : (seg.gapMs ?? 0) >= 1500;
      if (i > 0 && changed) who = who === "medico" ? "paciente" : "medico";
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

  // Evidencia médica (solo especialidades con pack y fuentes cargadas): fragmentos que el modelo puede citar.
  const specialty = (await getProvider(c.providerId))?.specialty ?? "";
  const specialtyPack = loadSpecialtyPack(specialty);
  const evidence = specialtyPack
    ? await retrieveEvidence(specialty, clean.map((s) => s.text).join(" "), ficha)
    : [];

  const userContent =
    `## Ficha\n${ficha}\n\n## Historia previa\n${historyForScribe(await patientHistory(c))}\n\n` +
    `## Pre-consulta (lo escribió el paciente antes de venir)\n` +
    `${intakeForScribe(c.appointmentId ? (await getJourney(c.appointmentId))?.intake : undefined)}\n\n` +
    (specialtyPack ? `## Evidencia disponible\n${evidenceForPrompt(evidence)}\n\n` : "") +
    `## Transcripción (${clean.length} segmentos)\n` +
    clean
      .map((s, i) => {
        const hints = [
          s.voice ? `voz ${s.voice}` : "",
          s.gapMs !== undefined ? `pausa previa ${(s.gapMs / 1000).toFixed(1)} s` : "",
          s.pitchHz ? `tono ${Math.round(s.pitchHz)} Hz` : "",
        ].filter(Boolean);
        return `[${i + 1}]${hints.length ? ` (${hints.join(" · ")})` : ""} ${s.text}`;
      })
      .join("\n");

  const client = new Anthropic();
  const draft = async (model: string) => {
    const t0 = Date.now();
    const res = await client.beta.messages.parse({
      model,
      max_tokens: 16000,
      // Opus/Sonnet: si el modelo declina por política, el servidor reintenta con otro modelo.
      ...(hasServerFallback(model) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
      system: scribeInstructions(specialtyPack),
      messages: [{ role: "user", content: userContent }],
      output_config: { effort: SCRIBE_EFFORT, format: betaZodOutputFormat(ScribeSchema) },
    });
    // Solo cuentas, sin contenido: para medir costo y espera reales por consultorio.
    console.info("[consulta] scribe", {
      org: c.organizationId,
      model,
      ms: Date.now() - t0,
      input: res.usage.input_tokens,
      output: res.usage.output_tokens,
      cacheRead: res.usage.cache_read_input_tokens ?? 0,
    });
    if (res.stop_reason === "refusal" || !res.parsed_output) return null;
    // Piso de calidad: un rótulo de hablante por segmento y ninguna receta sin medicamento.
    const o = res.parsed_output;
    if (o.speakers.length !== clean.length || o.prescriptions.some((p) => !p.medication.trim())) return null;
    return o;
  };

  let out: z.infer<typeof ScribeSchema>;
  try {
    let first: z.infer<typeof ScribeSchema> | null = null;
    try {
      first = await draft(SCRIBE_MODEL);
    } catch (err) {
      if (err instanceof Anthropic.APIError && err.status === 401) throw err;
      console.error("[consulta] scribe error, reintento con", SCRIBE_FALLBACK_MODEL, err instanceof Anthropic.APIError ? `${err.status} ${err.message}` : err);
    }
    const res = first ?? (SCRIBE_FALLBACK_MODEL !== SCRIBE_MODEL ? await draft(SCRIBE_FALLBACK_MODEL) : null);
    if (!res) return withoutAI("La IA no pudo redactar la nota con esta transcripción.");
    out = res;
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

  const currentMeds = patient?.medications.map((m) => m.name) ?? [];
  // Una alergia que se mencionó recién en esta consulta también cuenta para las recetas.
  const newAllergies = out.fichaUpdates.filter((f) => f.type === "alergia").map((f) => f.value);
  out.prescriptions.forEach((p, i) => {
    const alerts = prescriptionAlerts(p.medication, {
      allergies: [...(patient?.allergies ?? []), ...newAllergies],
      currentMeds,
      otherNew: out.prescriptions.filter((_, j) => j !== i).map((o) => o.medication),
    });
    proposals.push({
      id: `rx${i}`,
      kind: "rx",
      title: `Receta · ${p.medication}${p.dose ? ` ${p.dose}` : ""}`,
      detail: [p.quantity, p.instructions, patient?.coverage].filter(Boolean).join(" · ") || "Completar posología",
      medication: p.medication,
      dose: p.dose,
      quantity: p.quantity ?? undefined,
      instructions: p.instructions ?? undefined,
      alerts: alerts.length ? alerts : undefined,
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

  // Cambios a la ficha: solo los que de verdad cambian algo.
  const has = (list: readonly string[], v: string) => list.some((x) => norm(x) === norm(v));
  const changes: FichaChange[] = [];
  for (const f of out.fichaUpdates) {
    const v = f.value.trim();
    if (!v) continue;
    if (f.type === "alergia" && !has(patient?.allergies ?? [], v)) changes.push({ type: "alergia", value: v });
    if (f.type === "antecedente" && !has(patient?.activeConditions ?? [], v)) changes.push({ type: "antecedente", value: v });
    if (f.type === "medicacion_alta" && !patient?.medications.some((m) => norm(m.name) === norm(v)))
      changes.push({ type: "medicacion_alta", value: v, dose: f.dose ?? "" });
    if (f.type === "medicacion_baja" && patient?.medications.some((m) => norm(m.name).includes(norm(v))))
      changes.push({ type: "medicacion_baja", value: v });
  }
  if (changes.length) {
    proposals.push({
      id: "ficha",
      kind: "ficha",
      title: "Actualizar la ficha",
      detail: changes.map((ch) => `${FICHA_LABEL[ch.type]}: ${ch.value}${ch.type === "medicacion_alta" && ch.dose ? ` ${ch.dose}` : ""}`).join(" · "),
      changes,
    });
  }

  out.referrals.forEach((r, i) => {
    proposals.push({
      id: `ref${i}`,
      kind: "deriv",
      title: `Interconsulta · ${r.specialty}`,
      detail: `${r.reason}${r.urgency !== "normal" ? ` · ${r.urgency}` : ""}`,
      specialty: r.specialty,
      reason: r.reason,
      urgency: r.urgency,
      summary: r.summary,
    });
  });

  const note: ClinicalNote = {
    ...out.note,
    considerar: out.considerar.filter((x) => x.trim()),
    sugerencias: out.sugerencias
      .filter((x) => x.texto.trim())
      .slice(0, 5)
      .map(({ evidencia, ...sg }) => {
        // Solo quedan las citas que existen en lo recuperado; un id inventado se descarta.
        const citas = resolveCitations(evidencia, evidence);
        return citas.length ? { ...sg, evidencia: citas } : sg;
      }),
  };
  await saveConsultationDraft(c.id, { transcript, note, proposals, durationSeconds });
  return { ok: true, transcript, note, proposals };
}

// ---------------------------------------------------------------------------
// Firma: recién acá se ejecutan las acciones elegidas.
// ---------------------------------------------------------------------------

/**
 * Recalcula las alertas de las recetas elegidas contra la ficha ACTUAL (pudo cambiar desde la
 * redacción). Devuelve las que no fueron reconocidas por el profesional.
 */
async function unacknowledgedRxAlerts(
  c: ConsultationRow,
  selected: string[],
  acknowledged: string[],
): Promise<{ id: string; medication: string; alerts: RxAlert[] }[]> {
  const rx = (c.proposals as Proposal[]).filter(
    (p): p is Extract<Proposal, { kind: "rx" }> => p.kind === "rx" && selected.includes(p.id),
  );
  if (!rx.length) return [];
  const patient = await getPatient(c.patientId);
  const currentMeds = patient?.medications.map((m) => m.name) ?? [];
  const ficha = (c.proposals as Proposal[]).find(
    (p): p is Extract<Proposal, { kind: "ficha" }> => p.kind === "ficha" && selected.includes(p.id),
  );
  const newAllergies = ficha?.changes.filter((ch) => ch.type === "alergia").map((ch) => ch.value) ?? [];
  return rx
    .map((p) => ({
      id: p.id,
      medication: p.medication,
      alerts: prescriptionAlerts(p.medication, {
        allergies: [...(patient?.allergies ?? []), ...newAllergies],
        currentMeds,
        otherNew: rx.filter((o) => o.id !== p.id).map((o) => o.medication),
      }),
    }))
    .filter((r) => r.alerts.length && !acknowledged.includes(r.id));
}

export async function signConsultation(
  actor: Actor,
  c: ConsultationRow,
  args: { note: ClinicalNote; selected: string[]; acknowledged?: string[] },
): Promise<Result<{ done: string[]; failed: string[] }> | { ok: false; error: string; status: 409; rxAlerts: { id: string; medication: string; alerts: RxAlert[] }[] }> {
  if (c.status !== "draft") return { ok: false, error: "La consulta ya está firmada.", status: 409 };
  if (!c.note) return { ok: false, error: "Primero hay que redactar la nota.", status: 409 };

  // Seguridad de recetas: con una alerta sin reconocer, no se firma nada.
  const acknowledged = args.acknowledged ?? [];
  const pendingAlerts = await unacknowledgedRxAlerts(c, args.selected, acknowledged);
  if (pendingAlerts.length) {
    return {
      ok: false,
      status: 409,
      error: "Hay recetas con alertas de alergia o interacción. Revisalas y confirmá para emitirlas.",
      rxAlerts: pendingAlerts,
    };
  }

  if (!(await claimConsultationForSigning(c.id))) {
    return { ok: false, error: "La consulta ya se está firmando o ya está firmada.", status: 409 };
  }

  const proposals = c.proposals as Proposal[];
  const chosen = proposals.filter((p) => args.selected.includes(p.id));
  const done: string[] = ["Nota guardada en el expediente"];
  const failed: string[] = [];
  const patient = await getPatient(c.patientId);

  // Lo que se ejecute queda registrado aunque una acción falle: la consulta se marca firmada igual
  // (volver a borrador permitiría repetir lo que ya se emitió).
  try {
    for (const p of chosen) {
      if (p.kind === "rx") {
        const req = await createPrescriptionRequest({
          organizationId: c.organizationId,
          patientId: c.patientId,
          medication: [p.medication, p.dose, p.quantity].filter(Boolean).join(" · "),
          decision: "approved",
          decidedBy: actor.name,
          note: p.instructions,
          consultationId: c.id,
          providerId: c.providerId,
        });
        done.push(`Receta ${req.id} emitida · ${p.medication}`);
        if (p.alerts?.length && acknowledged.includes(p.id)) {
          done.push(`⚠ ${p.medication}: emitida con alerta reconocida por ${actor.name} (${p.alerts.map((a) => a.message).join(" ")})`);
        }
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
        if (r.ok) {
          done.push(`Turno reservado · ${fmtStart(r.appointment.start)}`);
          await linkAppointmentToConsultation(r.appointment.id, c.id);
        } else failed.push(`Turno de control: ${r.error}`);
      } else if (p.kind === "msg") {
        await recordPatientMessage(c.organizationId, c.patientId, p.body, c.providerId);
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
      } else if (p.kind === "ficha") {
        const fresh = await getPatient(c.patientId);
        if (!fresh) continue;
        const add = (list: string[], type: "alergia" | "antecedente") => [
          ...list,
          ...p.changes.filter((ch) => ch.type === type && !list.some((x) => norm(x) === norm(ch.value))).map((ch) => ch.value),
        ];
        await updatePatient(c.patientId, {
          allergies: add(fresh.allergies, "alergia"),
          activeConditions: add(fresh.activeConditions, "antecedente"),
        });
        const meds = await listMedications(c.patientId);
        for (const ch of p.changes) {
          if (ch.type === "medicacion_alta") {
            await addMedication({ patientId: c.patientId, name: ch.value, dose: ch.dose, lastPrescribed: todayIso() });
          } else if (ch.type === "medicacion_baja") {
            const m = meds.find((x) => norm(x.name).includes(norm(ch.value)));
            if (m) await removeMedication(m.id);
          }
        }
        done.push(`Ficha actualizada · ${p.detail}`);
      } else if (p.kind === "deriv") {
        const r = await createReferral({
          organizationId: c.organizationId,
          patientId: c.patientId,
          fromProviderId: c.providerId,
          consultationId: c.id,
          specialty: p.specialty,
          reason: p.reason,
          summary: p.summary,
          urgency: p.urgency,
        });
        done.push(`Interconsulta ${r.id} · ${p.specialty}`);
      }
    }

  } catch (err) {
    console.error("[consulta] error al ejecutar acciones de la firma:", err);
    failed.push("Alguna acción no se pudo completar; revisá recetas, órdenes y turnos de este paciente");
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
