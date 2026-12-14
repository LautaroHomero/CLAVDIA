import { PATIENT_BOOKING_OFF_MESSAGE, patientCanBook, resolveBookingItem } from "@/lib/domain/booking-policy";
import { prescriptionAlerts } from "@/lib/domain/rx-safety";
import { z } from "zod";
import {
  addProviderCatalogItem,
  bookSlot,
  getSlot,
  buildDayReport,
  addMembership,
  cancelAppointmentById,
  createPrescriptionRequest,
  createProfessional,
  createUser,
  earlierOpeningToday,
  finishAttention,
  getAppointment,
  getClinicClock,
  getInvoice,
  getInvoicesForPatient,
  getLabResultsForPatient,
  getOrganization,
  getPatient,
  getProvider,
  getSavedDailyReport,
  getUserByDni,
  inProgressAppointment,
  joinPatientOrg,
  listAppointments,
  listOpenSlots,
  listOrganizations,
  listPatientNotices,
  listProviderCatalog,
  listProviders,
  nextScheduledAppointment,
  patientInOrg,
  patientNextAppointment,
  priceForReason,
  providerAgenda,
  providerNameTakenInOrg,
  listWeeklyScheduleRules,
  recordPatientMessage,
  regenerateProviderSlots,
  replaceWeeklyScheduleRules,
  refundInvoice as refundInvoiceInDb,
  replacePatientNotice,
  resolvePatientNotice,
  searchPatients,
  setAppointmentPrice,
  setAppointmentStatus,
  setClinicClock,
  setProviderFee,
  startAttention,
} from "@/lib/db/repo";
import { closeDay } from "@/lib/domain/close-day";
import type { DayReport } from "@/lib/db/repo";
import { listPendingRequests } from "@/lib/approvals/registry";
import { buildPatientBriefing } from "@/lib/domain/briefing";
import {
  bookAppointment,
  cancelAppointment as cancelAppointmentSvc,
  closeAppointment as closeAppointmentSvc,
  refreshWaitingNotices,
  rescheduleAppointment as rescheduleAppointmentSvc,
} from "@/lib/domain/scheduling";
import { recordAgentAction } from "@/lib/domain/agent-activity";
import { resolveOrCreatePatient } from "@/lib/domain/patients";
import {
  addStock as addStockLot,
  findStockItems,
  removeStock as removeStockFefo,
  stockOverview,
} from "@/lib/domain/stock";
import { todayIso, tomorrowIso, isStaleStart, shiftIso } from "@/lib/domain/clock";
import {
  changeRequestMessage,
  checkAppointmentAccess,
  checkRescheduleTarget,
  needsSignOff,
  requestChange,
} from "@/lib/domain/appointment-access";
import { consumeApproval } from "@/lib/approvals/registry";
import { sendPushToPatient } from "@/lib/notify/push";
import type { Actor, OrgRef, Role } from "@/lib/domain/types";
import { requestHuman } from "./request-human";
import { msg as errMsg } from "@/lib/domain/messages";

const ars = (n: number) => `$${n.toLocaleString("es-AR")}`;

// The agent passes `experimental_context: Actor` into every tool call.
type ToolCtx = { toolCallId?: string; experimental_context?: unknown } | undefined;

function actorOf(ctx: ToolCtx): Actor | undefined {
  const a = ctx?.experimental_context as Actor | undefined;
  return a && typeof a === "object" && "role" in a ? a : undefined;
}

/** Staff's active organization id (undefined for patients). */
const staffOrgId = (ctx: ToolCtx) => actorOf(ctx)?.activeOrg?.id;
const staffProviderId = (ctx: ToolCtx) => actorOf(ctx)?.activeOrg?.providerId;
const patientOrgIds = (ctx: ToolCtx) => actorOf(ctx)?.orgs.map((o) => o.id) ?? [];

/** Patients may only act on their own record. */
function scopePatientId(ctx: ToolCtx, requested: string): string {
  const actor = actorOf(ctx);
  return actor?.role === "paciente" && actor.patientId ? actor.patientId : requested;
}

/** Resolve which provider (in the staff's active org) a pricing/report tool targets. */
async function resolveProviderId(ctx: ToolCtx, ref?: string): Promise<string | { error: string }> {
  const actor = actorOf(ctx);
  if (actor?.role === "medico" && actor.activeOrg?.providerId) return actor.activeOrg.providerId;
  const orgId = staffOrgId(ctx);
  if (!orgId) return { error: "Elegí un consultorio para seguir." };
  if (!ref) return { error: "Indicá de qué profesional se trata (nombre o especialidad)." };
  if (ref.startsWith("prov_") && (await getProvider(ref))?.organizationId === orgId) return ref;
  const n = ref.trim().toLowerCase();
  const providers = await listProviders(orgId);
  const hit = providers.find(
    (p) =>
      p.name.toLowerCase().includes(n) || n.includes(p.name.toLowerCase()) || p.specialty.toLowerCase().includes(n),
  );
  return hit ? hit.id : { error: `No encontré al profesional "${ref}" en ${actor?.activeOrg?.name}.` };
}

/** Resolve which of the patient's organizations an action targets. */
function resolvePatientOrg(ctx: ToolCtx, ref?: string): OrgRef | { error: string } {
  const orgs = actorOf(ctx)?.orgs ?? [];
  if (orgs.length === 0)
    return { error: "No estás registrado en ningún consultorio. Usá listOrganizations y joinOrganization." };
  if (!ref) {
    return orgs.length === 1
      ? orgs[0]
      : { error: `Indicá en qué consultorio: ${orgs.map((o) => o.name).join(" / ")}.` };
  }
  const n = ref.trim().toLowerCase();
  const hit = orgs.find((o) => o.name.toLowerCase().includes(n) || n.includes(o.name.toLowerCase()) || o.id === ref);
  return hit ?? { error: `No estás registrado en "${ref}". Tus consultorios: ${orgs.map((o) => o.name).join(", ")}.` };
}

// ---------------------------------------------------------------------------
// Organizations
// ---------------------------------------------------------------------------

async function listOrganizationsStep() {
  "use step";
  const orgs = (await listOrganizations()).filter((o) => o.patientBooking === "open");
  return {
    organizations: orgs.map((o) => ({ id: o.id, name: o.name, address: o.address })),
    note: "Para atenderte en uno nuevo, usá joinOrganization con el nombre.",
  };
}

async function joinOrganizationStep({ organization }: { organization: string }, ctx: ToolCtx) {
  "use step";
  const actor = actorOf(ctx);
  if (actor?.role !== "paciente" || !actor.patientId) {
    return { ok: false, error: "Solo un paciente puede sumarse a un consultorio." };
  }
  const n = organization.trim().toLowerCase();
  const orgs = await listOrganizations();
  const org = orgs.find(
    (o) => o.name.toLowerCase().includes(n) || n.includes(o.name.toLowerCase()) || o.id === organization,
  );
  if (!org) {
    return {
      ok: false,
      error: `No encontré "${organization}". Opciones: ${orgs.map((o) => o.name).join(", ")}.`,
    };
  }
  if (await patientInOrg(actor.patientId, org.id)) {
    return { ok: true, message: `Ya estabas registrado en ${org.name}.` };
  }
  if (org.patientBooking !== "open") {
    return {
      ok: false,
      error: `${org.name} da de alta a sus pacientes por recepción. Comunicate con ellos para registrarte.`,
    };
  }
  await joinPatientOrg(actor.patientId, org.id);
  return { ok: true, organizationId: org.id, message: `Listo, ahora también te atendés en ${org.name}.` };
}

// ---------------------------------------------------------------------------
// Clinic info / patients
// ---------------------------------------------------------------------------

async function clinicInfoStep({ organization }: { organization?: string }, ctx: ToolCtx) {
  "use step";
  const actor = actorOf(ctx);
  let orgId: string | undefined;
  if (actor?.role === "paciente") {
    const r = resolvePatientOrg(ctx, organization);
    if ("error" in r) {
      return {
        ok: false,
        error: r.error,
        tusConsultorios: (actor.orgs ?? []).map((o) => o.name),
      };
    }
    orgId = r.id;
  } else {
    orgId = staffOrgId(ctx);
  }
  if (!orgId) return { ok: false, error: "Elegí un consultorio para seguir." };
  const [org, providers] = await Promise.all([getOrganization(orgId), listProviders(orgId, { activeOnly: true })]);
  return {
    ok: true,
    name: org!.name,
    address: org!.address,
    hours: org!.hours,
    phone: org!.phone,
    providers: providers.map((p) => ({ id: p.id, name: p.name, specialty: p.specialty })),
    prep: {
      laboratorio: "Ayuno de 8 horas. Se puede tomar agua.",
      resonancia: "Traer estudios previos. Avisar si tiene marcapasos o prótesis metálicas.",
      ecografiaAbdominal: "Ayuno de 6 horas.",
    },
  };
}

async function registerPatientStep(
  {
    fullName,
    dni,
    dateOfBirth,
    coverage,
    phone,
    email,
    reason,
  }: {
    fullName?: string;
    dni: string;
    dateOfBirth?: string;
    coverage?: string;
    phone?: string;
    email?: string;
    reason?: string;
  },
  ctx: ToolCtx,
) {
  "use step";
  const orgId = staffOrgId(ctx);
  if (!orgId) return { ok: false, error: "Elegí un consultorio para seguir." };
  const orgName = actorOf(ctx)?.activeOrg?.name ?? "este consultorio";

  const result = await resolveOrCreatePatient(
    { dni, fullName, dateOfBirth, coverage, phone, email, notes: reason },
    orgId,
  );
  if (!result.ok) return { ok: false, error: result.error };

  const { patient, alreadyExisted } = result;
  return {
    ok: true,
    patientId: patient.id,
    alreadyExisted,
    fullName: patient.fullName,
    dni: patient.dni,
    message: alreadyExisted
      ? `${patient.fullName} (DNI ${patient.dni}) ya estaba en el sistema; lo/la sumé a ${orgName}.`
      : `Paciente dado de alta en ${orgName}. Ya puede entrar: con su DNI o email y "Olvidé mi contraseña" elige su contraseña.`,
  };
}

type RegisterProfessionalInput = {
  role?: "medico" | "recepcion";
  dni: string;
  fullName?: string;
  email?: string;
  phone?: string;
  specialty?: string;
  roomLabel?: string;
};

async function registerProfessionalStep(input: RegisterProfessionalInput, ctx: ToolCtx) {
  "use step";
  // Un conflicto de identidad (DNI/email de otra cuenta) vuelve como mensaje, no como error que reintenta el paso.
  try {
    return await registerProfessional(input, ctx);
  } catch (err) {
    return { ok: false, error: `No se pudo dar de alta: ${(err as Error).message}` };
  }
}

async function registerProfessional(
  {
    role,
    dni,
    fullName,
    email,
    phone,
    specialty,
    roomLabel,
  }: {
    role?: "medico" | "recepcion";
    dni: string;
    fullName?: string;
    email?: string;
    phone?: string;
    specialty?: string;
    roomLabel?: string;
  },
  ctx: ToolCtx,
) {
  if (!actorOf(ctx)?.activeOrg?.canAdmin) {
    return { ok: false, error: "Solo la secretaría administrativa (o quien fundó el consultorio) puede dar de alta al equipo." };
  }
  const orgId = staffOrgId(ctx);
  if (!orgId) return { ok: false, error: "Elegí un consultorio para seguir." };
  if (!dni?.trim()) return { ok: false, error: "Indicá el DNI de la persona." };
  const kind = role === "recepcion" ? "recepcion" : "medico";
  const existing = await getUserByDni(dni);

  if (kind === "recepcion") {
    if (existing) {
      await addMembership({ userId: existing.id, organizationId: orgId, role: "recepcion", canAdmin: true });
      return {
        ok: true,
        role: "recepcion",
        name: existing.name,
        message: `${existing.name} ya estaba en el sistema; ahora también es secretaría de este consultorio.`,
      };
    }
    const mail = (email ?? "").trim().toLowerCase();
    if (!fullName?.trim()) return { ok: false, error: "Persona nueva: pedí el nombre." };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) {
      return { ok: false, error: "Persona nueva: pedí un email válido (le sirve para recuperar la contraseña)." };
    }
    if ((phone ?? "").replace(/\D/g, "").length < 8) {
      return { ok: false, error: "Persona nueva: pedí un teléfono válido." };
    }
    const userId = (
      await createUser({
        name: fullName,
        email: mail,
        role: "recepcion",
        dni,
        phone,
      })
    ).id;
    await addMembership({ userId, organizationId: orgId, role: "recepcion", canAdmin: true });
    return {
      ok: true,
      role: "recepcion",
      name: fullName,
      message: `Secretaría dada de alta. Entra con su DNI o email y "Olvidé mi contraseña" para elegir su contraseña.`,
    };
  }

  // kind === "medico"
  if (existing) {
    const { provider } = await createProfessional({
      organizationId: orgId,
      name: existing.name,
      email: existing.email,
      dni: existing.dni || dni,
      phone: existing.phone,
      specialty: (specialty ?? "").trim() || "A confirmar",
      roomLabel: roomLabel?.trim() || "A confirmar",
    });
    return {
      ok: true,
      role: "medico",
      providerId: provider.id,
      name: provider.name,
      message: `${existing.name} ya estaba en el sistema; lo/la sumé a este consultorio con agenda propia.`,
    };
  }

  const mail = (email ?? "").trim().toLowerCase();
  if (!fullName?.trim()) return { ok: false, error: "Profesional nuevo: pedí el nombre." };
  if (!specialty?.trim()) {
    return { ok: false, error: "Indicá el tipo de profesional (especialidad / profesión)." };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) {
    return { ok: false, error: "Profesional nuevo: pedí un email válido (le sirve para recuperar la contraseña)." };
  }
  if ((phone ?? "").replace(/\D/g, "").length < 8) {
    return { ok: false, error: "Profesional nuevo: pedí un teléfono válido." };
  }
  if (await providerNameTakenInOrg(orgId, fullName)) {
    return { ok: false, error: `Ya hay un profesional llamado "${fullName}" en este consultorio.` };
  }
  const { provider } = await createProfessional({
    organizationId: orgId,
    name: fullName,
    email: mail,
    dni,
    phone,
    specialty: specialty.trim(),
    roomLabel: roomLabel?.trim() || "A confirmar",
  });
  return {
    ok: true,
    role: "medico",
    providerId: provider.id,
    name: provider.name,
    specialty: provider.specialty,
    roomLabel: provider.roomLabel,
    message: `Profesional dado de alta con agenda. Entra con su DNI o email y "Olvidé mi contraseña" para elegir su contraseña.`,
  };
}

async function findPatientStep({ query }: { query: string }, ctx: ToolCtx) {
  "use step";
  const orgId = staffOrgId(ctx);
  if (!orgId) return { ok: false, error: "Elegí un consultorio para seguir." };
  const matches = await searchPatients(orgId, query);
  const result = {
    count: matches.length,
    matches: matches.map((p) => ({
      patientId: p.id,
      fullName: p.fullName,
      dni: p.dni,
      dateOfBirth: p.dateOfBirth,
      coverage: p.coverage,
    })),
  };
  // Única coincidencia → el llamado siguiente iba a ser getPatientBriefing sí o
  // sí (instructions.md §1); lo adelantamos acá y nos ahorramos ese round-trip
  // completo al modelo. Con 0 o >1 coincidencias no hay paciente identificado
  // todavía (toca askHumanInput), así que no tiene sentido calcularlo.
  if (matches.length === 1) {
    return { ...result, briefing: await buildPatientBriefing(matches[0].id, orgId) };
  }
  return result;
}

async function patientBriefingStep({ patientId }: { patientId: string }, ctx: ToolCtx) {
  "use step";
  const actor = actorOf(ctx);
  const pid = scopePatientId(ctx, patientId);
  const orgId = actor?.role === "paciente" ? undefined : staffOrgId(ctx);
  if (actor?.role !== "paciente" && orgId && !(await patientInOrg(pid, orgId))) {
    return { found: false, summary: "Ese paciente no está registrado en este consultorio." };
  }
  return buildPatientBriefing(pid, orgId);
}

async function availableSlotsStep(
  { date, providerId, organization }: { date?: string; providerId?: string; organization?: string },
  ctx: ToolCtx,
) {
  "use step";
  const actor = actorOf(ctx);
  let orgId: string | undefined;
  if (actor?.role === "paciente") {
    const r = resolvePatientOrg(ctx, organization);
    if ("error" in r) return { ok: false, error: r.error };
    orgId = r.id;
    if (!(await patientCanBook(orgId))) return { ok: false, error: PATIENT_BOOKING_OFF_MESSAGE };
  } else orgId = staffOrgId(ctx);
  if (!orgId) return { ok: false, error: "Elegí un consultorio para seguir." };

  const [slotsAllRaw, org] = await Promise.all([listOpenSlots(orgId, { date, providerId }), getOrganization(orgId)]);
  const slotsAll: typeof slotsAllRaw = [];
  for (const sl of slotsAllRaw) {
    if (actor?.role === "paciente" && !(await patientCanBook(orgId, sl.providerId))) continue;
    slotsAll.push(sl);
    if (slotsAll.length >= 20) break;
  }
  const slots = slotsAll;
  const slotViews = await Promise.all(
    slots.map(async (s) => {
      const provider = await getProvider(s.providerId);
      return {
        slotId: s.id,
        start: s.start.replace("T", " "),
        durationMinutes: s.durationMinutes,
        provider: provider?.name ?? s.providerId,
        specialty: provider?.specialty,
      };
    }),
  );
  return {
    today: todayIso(),
    organization: org?.name,
    count: slots.length,
    slots: slotViews,
  };
}

async function myAgendaStep({ date }: { date?: string }, ctx: ToolCtx) {
  "use step";
  const orgId = staffOrgId(ctx);
  if (!orgId) return { ok: false, error: "Elegí un consultorio para seguir." };
  const providerId = staffProviderId(ctx);
  const [appts, prov] = await Promise.all([
    listAppointments(orgId, { providerId, date }),
    providerId ? getProvider(providerId) : Promise.resolve(undefined),
  ]);
  const appointments = await Promise.all(
    appts.map(async (a) => {
      const [patient, pendingLabsAll, invoicesAll, provider] = await Promise.all([
        getPatient(a.patientId),
        getLabResultsForPatient(a.patientId, orgId),
        getInvoicesForPatient(a.patientId, orgId),
        getProvider(a.providerId),
      ]);
      const pendingLabs = pendingLabsAll.filter((l) => l.status === "pending-review");
      const unpaid = invoicesAll.filter((i) => i.status === "unpaid");
      return {
        appointmentId: a.id,
        start: a.start.replace("T", " "),
        patient: patient?.fullName ?? a.patientId,
        patientDni: patient?.dni,
        reason: a.reason,
        provider: provider?.name,
        flags: [
          ...pendingLabs.map((l) => `Resultado pendiente: ${l.panel}`),
          ...unpaid.map((i) => `Factura impaga: ${i.concept} (${ars(i.amount)})`),
        ],
      };
    }),
  );
  return {
    today: todayIso(),
    tomorrow: tomorrowIso(),
    organization: actorOf(ctx)?.activeOrg?.name,
    queriedDate: date ?? "todas las fechas",
    count: appts.length,
    scope: prov ? `${prov.name} · ${prov.specialty}` : "todo el consultorio",
    appointments,
  };
}

async function pendingApprovalsStep(_input: unknown, ctx: ToolCtx) {
  "use step";
  const items = await listPendingRequests(staffOrgId(ctx));
  return {
    count: items.length,
    note: "La decisión se toma desde el panel, no desde el chat.",
    requests: items.map((r) => ({
      token: r.token,
      kind: r.kind,
      action: r.action,
      patientName: r.patientName,
      riskLevel: r.riskLevel,
      requestedBy: r.requestedBy,
      createdAt: r.createdAt,
      summary: r.summary,
    })),
  };
}

// ---------------------------------------------------------------------------
// Appointments
// ---------------------------------------------------------------------------

async function scheduleAppointmentStep(
  {
    patientId,
    slotId,
    reason,
    organization,
    itemId,
  }: { patientId: string; slotId: string; reason: string; organization?: string; itemId?: string },
  ctx: ToolCtx,
) {
  "use step";
  const actor = actorOf(ctx);
  let orgId: string | undefined;
  if (actor?.role === "paciente") {
    const r = resolvePatientOrg(ctx, organization);
    if ("error" in r) return { ok: false, error: r.error };
    orgId = r.id;
  } else orgId = staffOrgId(ctx);
  if (!orgId) return { ok: false, error: "Elegí un consultorio para seguir." };
  const slot = await getSlot(slotId);
  if (!slot || (await getProvider(slot.providerId))?.organizationId !== orgId) {
    return { ok: false, error: errMsg.slotMissing };
  }
  if (actor?.role === "medico" && actor.activeOrg?.providerId && slot.providerId !== actor.activeOrg.providerId) {
    return { ok: false, error: "Ese horario no es de tu agenda." };
  }
  const forPatient = actor?.role === "paciente";
  if (forPatient && !(await patientCanBook(orgId, slot.providerId))) {
    return { ok: false, error: PATIENT_BOOKING_OFF_MESSAGE };
  }
  const resolved = await resolveBookingItem({ orgId, providerId: slot.providerId, itemId, reason, forPatient });
  if (!resolved.ok) return resolved;

  const pid = scopePatientId(ctx, patientId);
  if (!(await getPatient(pid))) return { ok: false, error: errMsg.patientMissing };
  if (!(await patientInOrg(pid, orgId))) {
    if (actor?.role === "paciente") await joinPatientOrg(pid, orgId);
    else return { ok: false, error: "Ese paciente no está registrado en este consultorio." };
  }
  const res = await bookAppointment({
    organizationId: orgId,
    patientId: pid,
    slotId,
    reason,
    itemId: resolved.item?.id,
  });
  if (!res.ok) return res;
  await recordAgentAction("agent.book", actor, res.appointment);
  const [org, provider] = await Promise.all([getOrganization(orgId), getProvider(res.appointment.providerId)]);
  return {
    ok: true,
    appointmentId: res.appointment.id,
    start: res.appointment.start.replace("T", " "),
    organization: org?.name,
    provider: provider?.name,
    reason: res.appointment.reason,
    price: res.price,
  };
}

async function cancelAppointmentStep({ appointmentId }: { appointmentId: string; reason: string }, ctx: ToolCtx) {
  "use step";
  const actor = actorOf(ctx);
  if (!actor) return { ok: false, error: "Tu sesión se cerró. Volvé a entrar." };
  const existing = await getAppointment(appointmentId);
  if (!existing) return { ok: false, error: errMsg.appointmentMissing };
  // Mismas reglas que la pantalla (dueño, consultorio, agenda del médico, «solo recepción», ya empezó).
  const access = await checkAppointmentAccess(actor, existing);
  if (!access.ok) return { ok: false, error: access.error };
  if (await needsSignOff(actor, existing)) {
    const { duplicate } = await requestChange(actor, existing, "cancel");
    return { ok: true, pending: true, message: changeRequestMessage("cancel", duplicate) };
  }
  const res = await cancelAppointmentSvc(appointmentId);
  if (!res.ok) return res;
  await recordAgentAction("agent.cancel", actor, res.appointment);
  return {
    ok: true,
    appointmentId: res.appointment.id,
    status: res.appointment.status,
    avisosEnviados: res.notices,
  };
}

async function rescheduleAppointmentStep(
  { appointmentId, newSlotId }: { appointmentId: string; newSlotId: string; reason: string },
  ctx: ToolCtx,
) {
  "use step";
  const actor = actorOf(ctx);
  if (!actor) return { ok: false, error: "Tu sesión se cerró. Volvé a entrar." };
  const existing = await getAppointment(appointmentId);
  if (!existing) return { ok: false, error: errMsg.appointmentMissing };
  const access = await checkAppointmentAccess(actor, existing);
  if (!access.ok) return { ok: false, error: access.error };
  const target = await checkRescheduleTarget(existing, newSlotId);
  if (!target.ok) return { ok: false, error: target.error };
  if (await needsSignOff(actor, existing)) {
    const { duplicate } = await requestChange(actor, existing, "reschedule", newSlotId);
    return { ok: true, pending: true, message: changeRequestMessage("reschedule", duplicate) };
  }
  const res = await rescheduleAppointmentSvc(appointmentId, newSlotId);
  if (!res.ok) return res;
  await recordAgentAction("agent.reschedule", actor, res.appointment);
  return {
    ok: true,
    previousAppointmentId: res.previousAppointmentId,
    appointmentId: res.appointment.id,
    start: res.appointment.start.replace("T", " "),
    avisosEnviados: res.notices,
  };
}

async function prescriptionRenewalStep(
  {
    patientId,
    medication,
    approvalToken,
    note,
  }: { patientId: string; medication: string; approvalToken?: string; note?: string },
  ctx: ToolCtx,
) {
  "use step";
  const actor = actorOf(ctx);
  const orgId = staffOrgId(ctx);
  if (!actor || !orgId) return { ok: false, error: "Elegí un consultorio para seguir." };
  if (!(await getPatient(patientId))) return { ok: false, error: errMsg.patientMissing };
  if (!(await patientInOrg(patientId, orgId))) return { ok: false, error: "Ese paciente no está en este consultorio." };
  // Una receta es una decisión clínica: la firma el/la profesional. Si la pide otro rol, el servidor
  // exige una aprobación real (resuelta en el panel por un médico), no el nombre que diga el modelo.
  let decidedBy = actor.name;
  if (actor.role !== "medico") {
    const ap = await consumeApproval(approvalToken, orgId, patientId);
    if (!ap.ok) return { ok: false, error: ap.error };
    if (ap.response.responderRole !== "medico") {
      return { ok: false, error: "Una renovación de receta la tiene que aprobar un profesional, no recepción." };
    }
    decidedBy = ap.response.respondedBy ?? "profesional";
  }
  // Red de seguridad sin IA: con alergia o interacción registrada, por chat no se emite.
  const patient = await getPatient(patientId);
  const alerts = prescriptionAlerts(medication, {
    allergies: patient?.allergies ?? [],
    currentMeds: patient?.medications.map((m) => m.name) ?? [],
  });
  if (alerts.length) {
    return {
      ok: false,
      error:
        "No se emitió: hay alertas de seguridad. Contale cada una al profesional tal cual y decile que, si igual quiere " +
        "recetarla, la emita desde la Consulta (ahí la confirma explícitamente).",
      alerts: alerts.map((a) => a.message),
    };
  }
  const req = await createPrescriptionRequest({
    organizationId: orgId,
    patientId,
    medication,
    decision: "approved",
    decidedBy,
    note,
  });
  return { ok: true, prescriptionRequestId: req.id, medication: req.medication, status: req.status, approvedBy: decidedBy };
}

async function sendPatientMessageStep(
  { patientId, message }: { patientId: string; message: string },
  ctx: ToolCtx,
) {
  "use step";
  const orgId = staffOrgId(ctx);
  if (!orgId) return { ok: false, error: "Elegí un consultorio para seguir." };
  if (!(await getPatient(patientId))) return { ok: false, error: errMsg.patientMissing };
  if (!(await patientInOrg(patientId, orgId))) return { ok: false, error: "Ese paciente no está en este consultorio." };
  const msg = await recordPatientMessage(orgId, patientId, message);
  return { ok: true, messageId: msg.id, sentAt: msg.sentAt };
}

/** Desde este monto, un reembolso pedido por recepción necesita aprobación de otra persona. */
const REFUND_APPROVAL_FROM = 50_000;

async function refundInvoiceStep(
  { invoiceId, approvalToken }: { invoiceId: string; reason: string; approvalToken?: string },
  ctx: ToolCtx,
) {
  "use step";
  const actor = actorOf(ctx);
  const inv = await getInvoice(invoiceId);
  if (!actor || !inv) return { ok: false, error: errMsg.invoiceMissing };
  if (staffOrgId(ctx) !== inv.organizationId) {
    return { ok: false, error: "Esa factura es de otro consultorio." };
  }
  let approvedBy = actor.name;
  if (actor.role !== "medico" && inv.amount >= REFUND_APPROVAL_FROM) {
    const ap = await consumeApproval(approvalToken, inv.organizationId, invoiceId);
    if (!ap.ok) return { ok: false, error: ap.error };
    const r = ap.response;
    if (r.responderUserId === actor.userId) return { ok: false, error: "El reembolso lo tiene que aprobar otra persona." };
    if (r.responderRole !== "medico" && !r.responderIsAdmin) {
      return { ok: false, error: "Un reembolso de este monto lo aprueba un profesional o un administrador." };
    }
    approvedBy = r.respondedBy ?? "equipo";
  }
  try {
    const done = await refundInvoiceInDb(invoiceId);
    return { ok: true, invoiceId: done.id, status: done.status, amount: done.amount, approvedBy };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

// ---------------------------------------------------------------------------
// Pricing & daily reports
// ---------------------------------------------------------------------------

async function listCatalogStep({ provider }: { provider?: string }, ctx: ToolCtx) {
  "use step";
  const pid = await resolveProviderId(ctx, provider);
  if (typeof pid !== "string") return { ok: false, error: pid.error };
  const [p, prices] = await Promise.all([getProvider(pid), listProviderCatalog(pid)]);
  return {
    ok: true,
    providerId: pid,
    professional: p!.name,
    specialty: p!.specialty,
    consultaEstandar: p!.defaultFee,
    practicas: prices.map((i) => ({ label: i.label, amount: i.amount })),
  };
}

// ---------------------------------------------------------------------------
// Stock de insumos (la lógica y los permisos viven en domain/stock.ts)
// ---------------------------------------------------------------------------

async function checkStockStep({ query }: { query?: string }, ctx: ToolCtx) {
  "use step";
  const actor = actorOf(ctx);
  if (!actor) return { ok: false, error: "Tu sesión se cerró. Volvé a entrar." };
  if (query?.trim()) {
    const r = await findStockItems(actor, query);
    if (!r.ok) return { ok: false, error: r.error };
    return {
      ok: true,
      productos: r.matches.map((i) => ({
        itemId: i.id,
        nombre: i.name,
        disponible: i.available,
        minimo: i.minQuantity,
        bajo: i.low,
        proximoVencimiento: i.lots.find((l) => l.expiresOn && !l.expired)?.expiresOn ?? null,
      })),
    };
  }
  const r = await stockOverview(actor);
  if (!r.ok) return { ok: false, error: r.error };
  const o = r.overview;
  return {
    ok: true,
    stockBajo: o.low.map((i) => ({ itemId: i.id, nombre: i.name, disponible: i.available, minimo: i.minQuantity })),
    porVencer: o.expiringSoon.map((l) => ({ nombre: l.item, cantidad: l.quantity, vence: l.expiresOn })),
    vencidos: o.expired.map((l) => ({ nombre: l.item, cantidad: l.quantity, vencio: l.expiresOn })),
  };
}

async function addStockStep(
  v: { itemId: string; quantity: number; expiresOn?: string; lotCode?: string },
  ctx: ToolCtx,
) {
  "use step";
  const actor = actorOf(ctx);
  if (!actor) return { ok: false, error: "Tu sesión se cerró. Volvé a entrar." };
  const r = await addStockLot(actor, v, "agent");
  return r.ok ? { ok: true, producto: r.item, disponible: r.available } : { ok: false, error: r.error };
}

async function removeStockStep(
  v: { itemId: string; quantity: number; reason?: "uso" | "perdida" | "ajuste"; note?: string; appointmentId?: string },
  ctx: ToolCtx,
) {
  "use step";
  const actor = actorOf(ctx);
  if (!actor) return { ok: false, error: "Tu sesión se cerró. Volvé a entrar." };
  const r = await removeStockFefo(actor, v, "agent");
  return r.ok
    ? { ok: true, producto: r.item, descontado: r.taken, faltante: r.shortfall, disponible: r.available, stockBajo: r.low }
    : { ok: false, error: r.error };
}

// ---------------------------------------------------------------------------
// Horario de trabajo (abrir / modificar la agenda de un profesional)
// ---------------------------------------------------------------------------

const WEEKDAY_NUM = { domingo: 0, lunes: 1, martes: 2, miercoles: 3, jueves: 4, viernes: 5, sabado: 6 } as const;
const WEEKDAY_NAME = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const WEEKDAY_ENUM = z.enum(["lunes", "martes", "miercoles", "jueves", "viernes", "sabado", "domingo"]);

const describeRules = (rules: { weekday: number; startTime: string; endTime: string }[]) =>
  [...rules]
    .sort((a, b) => ((a.weekday + 6) % 7) - ((b.weekday + 6) % 7) || a.startTime.localeCompare(b.startTime))
    .map((r) => `${WEEKDAY_NAME[r.weekday]} ${r.startTime}–${r.endTime}`);

/** Solo el propio profesional o secretaría/admin del consultorio (mismo gate que el endpoint REST). */
function canEditScheduleOf(ctx: ToolCtx, provider: { id: string; organizationId: string }): boolean {
  const actor = actorOf(ctx);
  if (!actor?.activeOrg || provider.organizationId !== actor.activeOrg.id) return false;
  // Mismo criterio que `canEditProviderSchedule` (lib/auth/actor.ts).
  return (
    (actor.role === "medico" && actor.activeOrg.providerId === provider.id) ||
    actor.role === "recepcion" ||
    Boolean(actor.activeOrg.canAdmin)
  );
}

async function getProviderScheduleStep({ provider }: { provider?: string }, ctx: ToolCtx) {
  "use step";
  const pid = await resolveProviderId(ctx, provider);
  if (typeof pid !== "string") return { ok: false, error: pid.error };
  const p = await getProvider(pid);
  if (!p || p.organizationId !== staffOrgId(ctx)) return { ok: false, error: "Ese profesional es de otro consultorio." };
  const rules = await listWeeklyScheduleRules(pid);
  return {
    ok: true,
    professional: p.name,
    configurado: rules.length > 0,
    horario: describeRules(rules),
    message: rules.length ? undefined : `${p.name} todavía no tiene horario de trabajo: no tiene turnos para ofrecer.`,
  };
}

async function setProviderScheduleStep(
  {
    provider,
    windows,
    mode,
  }: {
    provider?: string;
    windows: { days: z.infer<typeof WEEKDAY_ENUM>[]; startTime: string; endTime: string }[];
    mode?: "agregar" | "reemplazar";
  },
  ctx: ToolCtx,
) {
  "use step";
  const pid = await resolveProviderId(ctx, provider);
  if (typeof pid !== "string") return { ok: false, error: pid.error };
  const p = await getProvider(pid);
  if (!p) return { ok: false, error: "Profesional no encontrado." };
  if (!canEditScheduleOf(ctx, p)) {
    return { ok: false, error: "Solo el propio profesional, recepción o un administrador pueden cambiar este horario." };
  }
  if (!Array.isArray(windows) || windows.length === 0) return { ok: false, error: "Indicá días y horario (ej. lunes a viernes de 9 a 13)." };

  const wanted: { weekday: number; startTime: string; endTime: string }[] = [];
  for (const w of windows) {
    for (const d of w.days ?? []) wanted.push({ weekday: WEEKDAY_NUM[d], startTime: w.startTime, endTime: w.endTime });
  }
  if (wanted.length === 0) return { ok: false, error: "Faltan los días de la semana." };

  const current = await listWeeklyScheduleRules(pid);
  const merged = mode === "reemplazar" ? wanted : [...current, ...wanted];
  // Franjas idénticas repetidas no son un conflicto: se quedan una sola vez.
  const seen = new Set<string>();
  const finalRules = merged
    .map((r) => ({ weekday: r.weekday, startTime: r.startTime, endTime: r.endTime }))
    .filter((r) => {
      const k = `${r.weekday}|${r.startTime}|${r.endTime}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });

  try {
    const saved = await replaceWeeklyScheduleRules(pid, p.organizationId, finalRules);
    const { conflicts } = await regenerateProviderSlots(pid, p.organizationId);
    return {
      ok: true,
      professional: p.name,
      horario: describeRules(saved),
      turnosFueraDeHorario: conflicts,
      message: `Agenda de ${p.name} actualizada: ya tiene turnos disponibles${
        conflicts ? `. Ojo: ${conflicts} turno(s) ya tomado(s) quedan fuera del nuevo horario (no se tocaron).` : "."
      }`,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "No se pudo guardar el horario." };
  }
}

async function setConsultationFeeStep({ provider, amount }: { provider?: string; amount: number }, ctx: ToolCtx) {
  "use step";
  const pid = await resolveProviderId(ctx, provider);
  if (typeof pid !== "string") return { ok: false, error: pid.error };
  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: "Importe inválido." };
  await setProviderFee(pid, amount);
  const p = await getProvider(pid);
  return { ok: true, professional: p!.name, consultaEstandar: Math.round(amount) };
}

async function addCatalogItemStep(
  { provider, label, amount }: { provider?: string; label: string; amount: number },
  ctx: ToolCtx,
) {
  "use step";
  const pid = await resolveProviderId(ctx, provider);
  if (typeof pid !== "string") return { ok: false, error: pid.error };
  if (!label?.trim()) return { ok: false, error: "Falta el nombre de la práctica." };
  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: "Importe inválido." };
  const p = await getProvider(pid);
  const item = await addProviderCatalogItem(p!.organizationId, pid, label, amount);
  return { ok: true, professional: p!.name, added: item };
}

async function markNoShowStep({ appointmentId }: { appointmentId: string }, ctx: ToolCtx) {
  "use step";
  const apt = await getAppointment(appointmentId);
  if (!apt) return { ok: false, error: errMsg.appointmentMissing };
  if (staffOrgId(ctx) !== apt.organizationId) return { ok: false, error: "Ese turno es de otro consultorio." };
  if (actorOf(ctx)?.role === "medico" && staffProviderId(ctx) && apt.providerId !== staffProviderId(ctx)) {
    return { ok: false, error: "Ese turno no es de tu agenda." };
  }
  const r = await closeAppointmentSvc(appointmentId, "no-show");
  return r.ok ? { ok: true, appointmentId, status: "no-show" } : { ok: false, error: r.error };
}

async function markAttendedStep({ appointmentId }: { appointmentId: string }, ctx: ToolCtx) {
  "use step";
  const apt = await getAppointment(appointmentId);
  if (!apt) return { ok: false, error: errMsg.appointmentMissing };
  const actor = actorOf(ctx);
  if (actor?.role !== "paciente" && staffOrgId(ctx) !== apt.organizationId) {
    return { ok: false, error: "Ese turno es de otro consultorio." };
  }
  if (actor?.role === "medico" && staffProviderId(ctx) && apt.providerId !== staffProviderId(ctx)) {
    return { ok: false, error: "Ese turno no es de tu agenda." };
  }
  if (apt.status === "cancelled") return { ok: false, error: "El turno está cancelado." };
  await setAppointmentStatus(appointmentId, "completed");
  const price = apt.price || (await priceForReason(apt.providerId, apt.reason));
  if (!apt.price) await setAppointmentPrice(appointmentId, price);
  // Atender no es cobrar: el ingreso se registra cuando recepción cobra en Caja.
  return {
    ok: true,
    appointmentId,
    status: "completed",
    precioEsperado: price,
    message: "Quedó atendido y pendiente de cobro en Caja.",
  };
}

function reportSummary(r: DayReport): Record<string, unknown> {
  return {
    date: r.date,
    recaudadoTotal: r.clinicRevenue,
    porMedioDePago: r.byMethod,
    ventasSinProfesional: r.otherRevenue,
    atendidosTotal: r.totalAttended,
    atendidosSinCobrar: r.unsettledCount,
    porProfesional: r.providers
      .filter((p) => p.attendedCount + p.cancelledCount + p.stillScheduled > 0)
      .map((p) => ({
        profesional: p.providerName,
        especialidad: p.specialty,
        atendidos: p.attendedCount,
        cancelados: p.cancelledCount,
        pendientes: p.stillScheduled,
        recaudado: p.revenue,
        detalle: p.attended.map(
          (a) => `${a.time} ${a.patient} — ${a.reason} (${a.settled ? `cobrado ${ars(a.charged)}` : `sin cobrar, esperado ${ars(a.expected)}`})`,
        ),
      })),
  };
}

async function dailyReportStep({ date, provider }: { date?: string; provider?: string }, ctx: ToolCtx) {
  "use step";
  const orgId = staffOrgId(ctx);
  if (!orgId) return { ok: false, error: "Elegí un consultorio para seguir." };
  const day = date?.trim() || todayIso();
  const actor = actorOf(ctx);
  let providerId: string | undefined;
  if (actor?.role === "medico") providerId = staffProviderId(ctx);
  else if (provider) {
    const r = await resolveProviderId(ctx, provider);
    if (typeof r !== "string") return { ok: false, error: r.error };
    providerId = r;
  }
  const [report, saved] = await Promise.all([
    buildDayReport(orgId, day, providerId),
    getSavedDailyReport(orgId, day, providerId ?? ""),
  ]);
  return {
    ok: true,
    organization: actor?.activeOrg?.name,
    ...reportSummary(report),
    cierreOficial: saved ? `hecho por ${saved.generatedBy} el ${saved.generatedAt}` : "todavía no se cerró el día",
  };
}

async function closeDayStep({ date }: { date?: string }, ctx: ToolCtx) {
  "use step";
  const r = await closeDay(actorOf(ctx), date);
  return r.ok ? { ok: true, ...reportSummary(r.report) } : r;
}

// ---------------------------------------------------------------------------
// Live agenda
// ---------------------------------------------------------------------------

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const fromMin = (m: number) =>
  `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

function agendaSummary(a: Awaited<ReturnType<typeof providerAgenda>>) {
  return {
    reloj: a.clock,
    marcha: a.running,
    desfasajeMin: a.offsetMinutes,
    atendidosHoy: a.attendedToday,
    enEspera: [...(a.next ? [a.next] : []), ...a.upcoming].map(
      (e) => `${e.scheduled}→~${e.estimated} ${e.patientName} (${e.reason})`,
    ),
  };
}

async function warnDelayStep(
  { extraMinutes, reason }: { extraMinutes?: number; reason?: string },
  ctx: ToolCtx,
) {
  "use step";
  const orgId = staffOrgId(ctx);
  const providerId = staffProviderId(ctx);
  if (!orgId || !providerId) {
    return { ok: false, error: "Esta herramienta es para el profesional (se demora en su consulta)." };
  }
  const extra = Math.max(5, Math.round(extraMinutes ?? 15));
  const agenda = await providerAgenda(providerId, todayIso());
  const pending = [...(agenda.next ? [agenda.next] : []), ...agenda.upcoming];
  // Turnos cuyo horario ya pasó y siguen "programados": nadie los cerró, no tiene sentido avisarles.
  const waiting = pending.filter((e) => !isStaleStart(`${todayIso()}T${e.scheduled}:00`));
  if (waiting.length === 0) {
    return {
      ok: true,
      message:
        pending.length > 0
          ? `No hay pacientes esperando a los que avisar: ${pending.length} turno(s) de hoy ya pasaron de hora sin cerrarse (marcalos como atendidos o ausentes).`
          : "No hay pacientes esperando a los que avisar.",
      avisosEnviados: [],
    };
  }
  const because = reason?.trim() ? ` (${reason.trim()})` : "";
  const out: { patient: string; message: string }[] = [];
  for (const e of waiting) {
    const est = fromMin(toMin(e.estimated) + extra);
    const msg =
      `El/la profesional se está demorando${because}. Tu turno de las ${e.scheduled} ` +
      `podría correrse ~${extra} min (estimado ~${est}). Te confirmamos apenas se libere; ` +
      `si preferís, podés venir más tarde.`;
    await replacePatientNotice(orgId, e.appointmentId, e.patientId, todayIso(), msg);
    // Push al celular del paciente (si tiene los avisos activados).
    await sendPushToPatient(e.patientId, {
      title: `Demora de ~${extra} min`,
      body: `Tu turno de las ${e.scheduled} se estima ahora ~${est}.${because ? ` ${because.trim()}` : ""}`,
      url: "/",
      tag: `aviso-${e.appointmentId}`,
    });
    out.push({ patient: e.patientName, message: msg });
  }
  // La agenda queda corrida: la hora estimada de cada paciente que espera refleja la demora anunciada.
  // Se parte de lo que ocurra DESPUÉS: el reloj de la agenda o, si está atrás (p. ej. quedó de una consulta
  // anterior), la hora programada del primero que espera. Si no, la demora se sumaría lejos de su turno
  // y el paciente vería su hora sin cambios.
  const clockNow = await getClinicClock(providerId, todayIso());
  const firstStart = `${todayIso()}T${waiting[0].scheduled}:00`;
  await setClinicClock(providerId, todayIso(), shiftIso(clockNow > firstStart ? clockNow : firstStart, extra));
  return { ok: true, extraMinutes: extra, avisosEnviados: out };
}

async function nextPatientStep(_input: unknown, ctx: ToolCtx) {
  "use step";
  const orgId = staffOrgId(ctx);
  const providerId = staffProviderId(ctx);
  if (!orgId || !providerId) return { ok: false, error: "Esta herramienta es para el profesional." };

  const agenda = await providerAgenda(providerId, todayIso());
  const target = agenda.inAttention ?? agenda.next;
  if (!target) {
    return { ok: true, message: "No quedan pacientes en la agenda de hoy.", agenda: agendaSummary(agenda) };
  }
  const briefing = await buildPatientBriefing(target.patientId, orgId);
  return {
    ok: true,
    estado: agenda.inAttention ? "en atención" : "próximo",
    turno: {
      appointmentId: target.appointmentId,
      paciente: target.patientName,
      motivo: target.reason,
      programado: target.scheduled,
      estimado: target.estimated,
      cumpleAniosHoy: target.isBirthday,
    },
    resumenPaciente: briefing.summary,
    agenda: agendaSummary(agenda),
  };
}

async function startAttentionStep({ appointmentId }: { appointmentId?: string }, ctx: ToolCtx) {
  "use step";
  const provId = staffProviderId(ctx);
  const a = appointmentId
    ? await getAppointment(appointmentId)
    : provId
      ? await nextScheduledAppointment(provId, todayIso())
      : undefined;
  if (!a) return { ok: false, error: "No encontré el turno a iniciar." };
  if (provId && a.providerId !== provId) return { ok: false, error: "Ese turno no es de tu agenda." };
  try {
    const started = await startAttention(a.id);
    const notified = await refreshWaitingNotices(a.organizationId, a.providerId);
    const [patient, agenda] = await Promise.all([
      getPatient(started.patientId),
      providerAgenda(a.providerId, todayIso()),
    ]);
    return {
      ok: true,
      enAtencion: patient?.fullName,
      agenda: agendaSummary(agenda),
      avisosEnviados: notified,
    };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

async function finishAttentionStep(
  { appointmentId, actualMinutes }: { appointmentId?: string; actualMinutes?: number; note?: string },
  ctx: ToolCtx,
) {
  "use step";
  const provId = staffProviderId(ctx);
  const a = appointmentId
    ? await getAppointment(appointmentId)
    : provId
      ? await inProgressAppointment(provId, todayIso())
      : undefined;
  if (!a) return { ok: false, error: "No hay ninguna atención en curso para cerrar." };
  if (provId && a.providerId !== provId) return { ok: false, error: "Ese turno no es de tu agenda." };
  try {
    await finishAttention(a.id, actualMinutes);
    const notified = await refreshWaitingNotices(a.organizationId, a.providerId);
    const [agenda, patient] = await Promise.all([
      providerAgenda(a.providerId, todayIso()),
      getPatient(a.patientId),
    ]);
    return {
      ok: true,
      cerrado: patient?.fullName,
      duracionMin: actualMinutes ?? a.durationMinutes,
      agenda: agendaSummary(agenda),
      proximo: agenda.next
        ? `${agenda.next.patientName} — programado ${agenda.next.scheduled}, estimado ~${agenda.next.estimated}`
        : "no quedan turnos",
      avisosEnviados: notified,
    };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

async function myVisitStatusStep(_input: unknown, ctx: ToolCtx) {
  "use step";
  const actor = actorOf(ctx);
  if (actor?.role !== "paciente" || !actor.patientId) {
    return { ok: false, error: "Esta herramienta es para el paciente." };
  }
  const appt = await patientNextAppointment(actor.patientId, todayIso(), patientOrgIds(ctx));
  const noticesRaw = await listPatientNotices(actor.patientId, todayIso());
  const notices = noticesRaw.map((n) => n.message);
  if (!appt) return { ok: true, tenesTurnoHoy: false, avisos: notices };

  const agenda = await providerAgenda(appt.providerId, todayIso());
  const entry =
    [agenda.inAttention, agenda.next, ...agenda.upcoming].find((e) => e?.appointmentId === appt.id) ?? null;
  const [earlier, org] = await Promise.all([
    entry ? earlierOpeningToday(appt.providerId, todayIso(), entry.estimated) : Promise.resolve(undefined),
    getOrganization(appt.organizationId),
  ]);
  return {
    ok: true,
    tenesTurnoHoy: true,
    consultorio: org?.name,
    profesional: agenda.providerName,
    motivo: appt.reason,
    programado: entry?.scheduled,
    estimadoAhora: entry?.estimated,
    demoraMin: entry?.delayMinutes ?? 0,
    marchaAgenda: agenda.running,
    hayLugarAntes: earlier ? earlier.time : null,
    avisos: notices,
  };
}

async function changeMyVisitTimeStep({ direction }: { direction: "later" | "earlier" }, ctx: ToolCtx) {
  "use step";
  const actor = actorOf(ctx);
  if (actor?.role !== "paciente" || !actor.patientId) {
    return { ok: false, error: "Esta herramienta es para el paciente." };
  }
  const appt = await patientNextAppointment(actor.patientId, todayIso(), patientOrgIds(ctx));
  if (!appt) return { ok: false, error: "No tenés un turno hoy." };
  const agenda = await providerAgenda(appt.providerId, todayIso());
  const entry = [agenda.next, ...agenda.upcoming].find((e) => e?.appointmentId === appt.id) ?? null;

  if (direction === "later") {
    const notices = await listPatientNotices(actor.patientId, todayIso());
    for (const n of notices) await resolvePatientNotice(n.id);
    return {
      ok: true,
      accion: "confirmado-mas-tarde",
      mensaje: `Perfecto. Vení tranquilo/a, te esperamos alrededor de las ${entry?.estimated ?? entry?.scheduled}.`,
    };
  }

  const opening = await earlierOpeningToday(
    appt.providerId,
    todayIso(),
    entry?.estimated ?? entry?.scheduled ?? "23:59",
  );
  if (!opening) return { ok: true, accion: "sin-lugar-antes", mensaje: "Por ahora no hay lugar para adelantarte." };
  await cancelAppointmentById(appt.id);
  const moved = await bookSlot({
    organizationId: appt.organizationId,
    patientId: appt.patientId,
    slotId: opening.slotId,
    reason: appt.reason,
  });
  await setAppointmentPrice(moved.id, appt.price || (await priceForReason(moved.providerId, appt.reason)));
  const notices = await listPatientNotices(actor.patientId, todayIso());
  for (const n of notices) await resolvePatientNotice(n.id);
  return {
    ok: true,
    accion: "adelantado",
    nuevoHorario: opening.time,
    appointmentId: moved.id,
    mensaje: `Listo, te adelantamos a las ${opening.time}.`,
  };
}

// ---------------------------------------------------------------------------
// Tool set
// ---------------------------------------------------------------------------

export const secretaryTools = {
  listOrganizations: {
    description:
      "Para el PACIENTE: lista los consultorios donde puede atenderse. Para sumarse a uno nuevo, usá joinOrganization.",
    inputSchema: z.object({}),
    execute: listOrganizationsStep,
  },
  joinOrganization: {
    description: "Para el PACIENTE: se suma a un consultorio (por nombre) para poder pedir turnos ahí.",
    inputSchema: z.object({ organization: z.string() }),
    execute: joinOrganizationStep,
  },

  getClinicInfo: {
    description:
      "Datos del consultorio (dirección, horarios, profesionales, preparación de estudios). El paciente puede indicar cuál con `organization` si está en varios.",
    inputSchema: z.object({ organization: z.string().optional() }),
    execute: clinicInfoStep,
  },

  findPatient: {
    description:
      "Busca pacientes de ESTE consultorio por nombre, DNI, email o id. Si hay 0 o más de 1 coincidencia, no adivines: usá askHumanInput. Si hay una sola, la respuesta ya incluye su `briefing` (no llames getPatientBriefing de nuevo para ese paciente).",
    inputSchema: z.object({ query: z.string().describe("Nombre, DNI, email o id") }),
    execute: findPatientStep,
  },

  registerPatient: {
    description:
      "Da de alta un paciente en ESTE consultorio (médico/a o recepción). Si el paciente YA está en el sistema, con el DNI alcanza: se lo suma a este consultorio sin pedir nada más. Si es NUEVO, pedí además: nombre y apellido, fecha de nacimiento (AAAA-MM-DD), cobertura, email y teléfono (el email y el teléfono son obligatorios para el paciente nuevo: le sirven para recuperar la contraseña y entrar). En ambos casos el paciente queda habilitado a entrar con su DNI o email y 'Olvidé mi contraseña'.",
    inputSchema: z.object({
      dni: z.string().describe("DNI del paciente (obligatorio siempre)"),
      fullName: z.string().optional().describe("Solo si es paciente nuevo"),
      dateOfBirth: z.string().optional().describe("AAAA-MM-DD, solo si es paciente nuevo"),
      coverage: z.string().optional().describe("Obra social o prepaga, solo si es paciente nuevo"),
      phone: z.string().optional().describe("Teléfono, obligatorio si es paciente nuevo"),
      email: z.string().optional().describe("Email, obligatorio si es paciente nuevo"),
      reason: z.string().optional(),
    }),
    execute: registerPatientStep,
  },

  registerProfessional: {
    description:
      "Da de alta a alguien del equipo en ESTE consultorio (secretaría administrativa, o el/la fundador/a). Elegí `role`: 'medico' (default) para un/a profesional o 'recepcion' para secretaría administrativa. Si la persona YA está en el sistema, con el DNI alcanza: se la suma acá (el profesional con agenda propia). Si es NUEVA, pedí además: nombre, email y teléfono (y la especialidad si es 'medico'). La persona entra con su DNI o email y 'Olvidé mi contraseña' para elegir su contraseña — no se asignan contraseñas a mano.",
    inputSchema: z.object({
      role: z.enum(["medico", "recepcion"]).optional().describe("'medico' (default) o 'recepcion'"),
      dni: z.string().describe("DNI de la persona (obligatorio siempre)"),
      fullName: z.string().optional().describe("Nombre con título si es profesional; solo si es persona nueva"),
      email: z.string().optional().describe("Email para ingresar / recuperar contraseña; obligatorio si es persona nueva"),
      phone: z.string().optional().describe("Teléfono; obligatorio si es persona nueva"),
      specialty: z.string().optional().describe("Tipo de profesional (solo role='medico', persona nueva)"),
      roomLabel: z.string().optional(),
    }),
    execute: registerProfessionalStep,
  },

  getPatientBriefing: {
    description:
      "Resumen del paciente para este consultorio (antecedentes, alergias, medicación, próximos turnos, pendientes). Llamalo SIEMPRE apenas identifiques al paciente.",
    inputSchema: z.object({ patientId: z.string() }),
    execute: patientBriefingStep,
  },

  listMyAgenda: {
    description:
      "Agenda de turnos de ESTE consultorio. Para el rol médico/a viene filtrada a su agenda. Incluye alertas por paciente. Filtro opcional por fecha YYYY-MM-DD.",
    inputSchema: z.object({ date: z.string().optional() }),
    execute: myAgendaStep,
  },

  listPendingApprovals: {
    description: "Bandeja de pedidos human-in-the-loop en espera de ESTE consultorio. Solo lectura.",
    inputSchema: z.object({}),
    execute: pendingApprovalsStep,
  },

  listAvailableSlots: {
    description:
      "Horarios de turno disponibles. El paciente puede indicar el consultorio con `organization`. Filtros: date (YYYY-MM-DD), providerId.",
    inputSchema: z.object({
      date: z.string().optional(),
      providerId: z.string().optional(),
      organization: z.string().optional(),
    }),
    execute: availableSlotsStep,
  },

  scheduleAppointment: {
    description:
      "Agenda un turno en un horario libre. El paciente puede indicar `organization` si está en varios. Sobreturno / urgencia / fuera de horario: pedí antes requestHumanApproval.",
    inputSchema: z.object({
      patientId: z.string(),
      slotId: z.string(),
      reason: z.string(),
      organization: z.string().optional(),
      itemId: z.string().optional().describe("Id de la práctica del catálogo (listCatalog), si el paciente eligió una."),
    }),
    execute: scheduleAppointmentStep,
  },

  cancelAppointment: {
    description:
      "Cancela un turno agendado. Con menos de 24 h o si es un estudio de alto costo, pedí antes requestHumanApproval.",
    inputSchema: z.object({ appointmentId: z.string(), reason: z.string() }),
    execute: cancelAppointmentStep,
  },

  rescheduleAppointment: {
    description: "Reprograma un turno a un nuevo horario. Mismas reglas de aprobación que cancelAppointment.",
    inputSchema: z.object({ appointmentId: z.string(), newSlotId: z.string(), reason: z.string() }),
    execute: rescheduleAppointmentStep,
  },

  createPrescriptionRenewal: {
    description:
      "Registra una renovación de receta. Médico/a: directo para sus pacientes. Recepción: primero requestHumanApproval (la aprueba un profesional) y pasá el approvalToken que devuelve; sin eso el servidor la rechaza.",
    inputSchema: z.object({
      patientId: z.string(),
      medication: z.string(),
      approvalToken: z.string().optional(),
      note: z.string().optional(),
    }),
    execute: prescriptionRenewalStep,
  },

  sendPatientMessage: {
    description:
      "Envía un mensaje al paciente. Recordatorios/avisos: directo. Si incluye resultados o datos clínicos: pedí antes requestHumanApproval.",
    inputSchema: z.object({ patientId: z.string(), message: z.string() }),
    execute: sendPatientMessageStep,
  },

  refundInvoice: {
    description:
      "Marca una factura como reembolsada. Recepción: si el monto es ≥ $50.000 (o el motivo no es claro), primero requestHumanApproval y pasá el approvalToken que devuelve; la aprueba otra persona (profesional o administrador). Médico/a: directo.",
    inputSchema: z.object({ invoiceId: z.string(), reason: z.string(), approvalToken: z.string().optional() }),
    execute: refundInvoiceStep,
  },

  listCatalog: {
    description:
      "Catálogo de un profesional de ESTE consultorio: consulta estándar + prácticas, cada una con su precio. El profesional ve el suyo; recepción indica de quién.",
    inputSchema: z.object({ provider: z.string().optional() }),
    execute: listCatalogStep,
  },

  checkStock: {
    description:
      "Consulta el stock de insumos de ESTE consultorio. Con `query` busca un producto por nombre (devuelve itemId y disponible); sin `query` resume lo que está bajo el mínimo, por vencer y vencido. Cualquier staff.",
    inputSchema: z.object({ query: z.string().optional() }),
    execute: checkStockStep,
  },

  addStock: {
    description:
      "Ingresa un lote de un producto existente (buscá el itemId con checkStock). `expiresOn` en DD/MM/AAAA o MM/AAAA; vacío = no vence. Solo roles habilitados por el admin; confirmá cantidad y producto con la persona antes de cargar.",
    inputSchema: z.object({
      itemId: z.string(),
      quantity: z.number().int().positive(),
      expiresOn: z.string().optional(),
      lotCode: z.string().optional(),
    }),
    execute: addStockStep,
  },

  removeStock: {
    description:
      "Descuenta stock por uso, pérdida o ajuste (primero vence, primero sale; nunca de un lote vencido). Si no alcanza, descuenta lo que hay e informa el faltante. Solo roles habilitados por el admin.",
    inputSchema: z.object({
      itemId: z.string(),
      quantity: z.number().int().positive(),
      reason: z.enum(["uso", "perdida", "ajuste"]).optional(),
      note: z.string().optional(),
      appointmentId: z.string().optional(),
    }),
    execute: removeStockStep,
  },

  getProviderSchedule: {
    description:
      "Horario de trabajo semanal de un profesional de ESTE consultorio (qué días y franjas atiende). Si no tiene horario configurado, no tiene turnos para ofrecer. Recepción (indicando quién) o el propio profesional.",
    inputSchema: z.object({ provider: z.string().optional() }),
    execute: getProviderScheduleStep,
  },

  setProviderSchedule: {
    description:
      "ABRE o modifica la agenda de un profesional de ESTE consultorio: define los días y franjas en que atiende y genera sus turnos disponibles (el horario vale para siempre hasta que se cambie). Ej: lunes a viernes de 9:00 a 13:00 y martes y jueves de 15:00 a 18:00 → windows=[{days:[lunes..viernes],startTime:'09:00',endTime:'13:00'},{days:[martes,jueves],startTime:'15:00',endTime:'18:00'}]. `mode`: 'agregar' (default, suma a lo que ya tiene) o 'reemplazar' (pisa todo el horario — úsalo solo si piden cambiarlo por completo; antes mostrale el horario actual con getProviderSchedule). La duración de cada turno es la configurada para el profesional (30 min por defecto). Solo el propio profesional o la secretaría administrativa. Sin aprobación.",
    inputSchema: z.object({
      provider: z.string().optional().describe("Nombre o especialidad del profesional (el médico no lo necesita: es el suyo)"),
      windows: z
        .array(
          z.object({
            days: z.array(WEEKDAY_ENUM).describe("Días de la semana (sin tildes)"),
            startTime: z.string().describe("HH:MM 24 h, ej. '09:00'"),
            endTime: z.string().describe("HH:MM 24 h, ej. '13:00'"),
          }),
        )
        .min(1),
      mode: z.enum(["agregar", "reemplazar"]).optional(),
    }),
    execute: setProviderScheduleStep,
  },

  setConsultationFee: {
    description:
      "Define el precio de la consulta estándar de un profesional de ESTE consultorio. Recepción (indicando quién) o el propio profesional. Sin aprobación.",
    inputSchema: z.object({ provider: z.string().optional(), amount: z.number() }),
    execute: setConsultationFeeStep,
  },

  addCatalogItem: {
    description:
      "Agrega una práctica con su precio a un profesional de ESTE consultorio (ej. 'Crioterapia' $30000). Sin aprobación.",
    inputSchema: z.object({ provider: z.string().optional(), label: z.string(), amount: z.number() }),
    execute: addCatalogItemStep,
  },

  markAttended: {
    description:
      "Marca un turno como atendido (status 'completed') → suma a la recaudación del día. Recepción, o el profesional dueño del turno.",
    inputSchema: z.object({ appointmentId: z.string() }),
    execute: markAttendedStep,
  },

  markNoShow: {
    description:
      "Marca un turno como AUSENTE (el paciente no vino): deja de contar como pendiente y de demorar la agenda, y NO suma a la recaudación. Recepción, o el profesional dueño del turno. (Si nadie lo cierra, el sistema lo marca ausente solo 1 h después de su hora.)",
    inputSchema: z.object({ appointmentId: z.string() }),
    execute: markNoShowStep,
  },

  getDailyReport: {
    description:
      "Resumen del día de ESTE consultorio: atendidos, cancelados, pendientes y recaudado. El profesional ve el suyo; recepción todo (o filtra por profesional). Fecha opcional.",
    inputSchema: z.object({ date: z.string().optional(), provider: z.string().optional() }),
    execute: dailyReportStep,
  },

  closeDay: {
    description:
      "Cierre del día de ESTE consultorio (SOLO recepción): calcula y guarda el resumen del consultorio y de cada profesional.",
    inputSchema: z.object({ date: z.string().optional() }),
    execute: closeDayStep,
  },

  getNextPatient: {
    description:
      "Para el PROFESIONAL: el paciente en atención o el próximo, con su resumen para hoy (incluye si cumple años), horario programado vs. estimado, y cómo viene la agenda.",
    inputSchema: z.object({}),
    execute: nextPatientStep,
  },

  startAttention: {
    description:
      "Para el PROFESIONAL: registra que EMPEZÓ a atender (su 'ok'). Sin appointmentId toma el próximo. Fija la hora real y avisa a los pacientes que siguen si hay atraso/adelanto.",
    inputSchema: z.object({ appointmentId: z.string().optional() }),
    execute: startAttentionStep,
  },

  finishAttention: {
    description:
      "Para el PROFESIONAL: registra que TERMINÓ. Sin appointmentId cierra la atención en curso. Pasá `actualMinutes` si duró distinto. Recalcula la demora y reavisa; deja listo el resumen del siguiente.",
    inputSchema: z.object({
      appointmentId: z.string().optional(),
      actualMinutes: z.number().optional(),
      note: z.string().optional(),
    }),
    execute: finishAttentionStep,
  },

  warnDelay: {
    description:
      "Para el PROFESIONAL: mientras todavía atiende, avisa a los que siguen que PUEDE haber demora (tentativo). `extraMinutes` opcional (default 15), `reason` opcional.",
    inputSchema: z.object({ extraMinutes: z.number().optional(), reason: z.string().optional() }),
    execute: warnDelayStep,
  },

  getMyVisitStatus: {
    description:
      "Para el PACIENTE: estado de su próximo turno de hoy (en cualquiera de sus consultorios) — programado, estimado, demora, si hay lugar antes, y los avisos del consultorio.",
    inputSchema: z.object({}),
    execute: myVisitStatusStep,
  },

  changeMyVisitTime: {
    description:
      "Para el PACIENTE: 'later' = confirma que viene más tarde por la demora (no reagenda). 'earlier' = si hay un hueco antes con el mismo profesional hoy, adelanta el turno.",
    inputSchema: z.object({ direction: z.enum(["later", "earlier"]) }),
    execute: changeMyVisitTimeStep,
  },

  requestHumanApproval: {
    description:
      "Pausa el flujo y pide APROBACIÓN a una persona (panel). Devuelve { approved, note, respondedBy, timedOut }.",
    inputSchema: z.object({
      action: z.string(),
      summary: z.string(),
      riskLevel: z.enum(["bajo", "medio", "alto"]).optional(),
      patientName: z.string().optional(),
      details: z.string().optional(),
      subjectId: z
        .string()
        .optional()
        .describe("Id de lo que se aprueba: patientId para una receta, invoiceId para un reembolso. Sin esto, la aprobación no sirve para ejecutarlo."),
    }),
    execute: async (
      input: {
        action: string;
        summary: string;
        riskLevel?: "bajo" | "medio" | "alto";
        patientName?: string;
        details?: string;
        subjectId?: string;
      },
      ctx: ToolCtx,
    ) => {
      const orgId = staffOrgId(ctx) ?? actorOf(ctx)?.orgs[0]?.id ?? "";
      const res = await requestHuman({
        token: ctx?.toolCallId ?? `approval_${Date.now()}`,
        organizationId: orgId,
        kind: "approval",
        action: input.action,
        summary: input.summary,
        details: input.details,
        riskLevel: input.riskLevel,
        patientName: input.patientName,
        subjectId: input.subjectId,
        requestedBy: actorOf(ctx)?.name,
      });
      return {
        approved: res.approved ?? false,
        /** Para createPrescriptionRenewal / refundInvoice: el servidor valida esta aprobación. */
        approvalToken: ctx?.toolCallId,
        note: res.note,
        respondedBy: res.respondedBy,
        timedOut: res.timedOut ?? false,
      };
    },
  },

  askHumanInput: {
    description:
      "Pausa el flujo y pide ACLARACIÓN a una persona (identidad ambigua, dato faltante, intención poco clara). Si la respuesta es elegir entre alternativas conocidas (p. ej. varios pacientes de findPatient), pasalas en `options`: la persona elige con un botón y `answer` vuelve con el `label` elegido. Devuelve { answer, respondedBy, timedOut }.",
    inputSchema: z.object({
      question: z.string(),
      context: z.string(),
      patientName: z.string().optional(),
      options: z
        .array(z.object({ label: z.string(), detail: z.string().optional() }))
        .max(6)
        .optional()
        .describe("Alternativas para elegir con un botón. label = lo que vuelve como respuesta; detail = dato que ayuda a distinguir (DNI, turno)."),
    }),
    execute: async (
      input: { question: string; context: string; patientName?: string; options?: { label: string; detail?: string }[] },
      ctx: ToolCtx,
    ) => {
      const orgId = staffOrgId(ctx) ?? actorOf(ctx)?.orgs[0]?.id ?? "";
      const res = await requestHuman({
        token: ctx?.toolCallId ?? `input_${Date.now()}`,
        organizationId: orgId,
        kind: "input",
        action: "Aclaración",
        summary: `${input.question}\n\n_Contexto:_ ${input.context}${
          input.options?.length
            ? `\n\nOpciones: ${input.options.map((o) => (o.detail ? `${o.label} (${o.detail})` : o.label)).join(" · ")}`
            : ""
        }`,
        question: input.question,
        patientName: input.patientName,
        requestedBy: actorOf(ctx)?.name,
      });
      return { answer: res.answer ?? "", respondedBy: res.respondedBy, timedOut: res.timedOut ?? false };
    },
  },
};

// ---------------------------------------------------------------------------
// Which tools each role may use
// ---------------------------------------------------------------------------

const COMMON = [
  "getClinicInfo",
  "getPatientBriefing",
  "listAvailableSlots",
  "requestHumanApproval",
  "askHumanInput",
] as const;

export const TOOLS_BY_ROLE: Record<Role, (keyof typeof secretaryTools)[]> = {
  medico: [
    ...COMMON,
    "findPatient",
    "registerPatient",
    "listMyAgenda",
    "listPendingApprovals",
    "getNextPatient",
    "startAttention",
    "finishAttention",
    "warnDelay",
    "scheduleAppointment",
    "cancelAppointment",
    "rescheduleAppointment",
    "markAttended",
    "markNoShow",
    "createPrescriptionRenewal",
    "sendPatientMessage",
    "refundInvoice",
    "listCatalog",
    "getProviderSchedule",
    "setProviderSchedule",
    "setConsultationFee",
    "addCatalogItem",
    "getDailyReport",
    "checkStock",
    "addStock",
    "removeStock",
  ],
  recepcion: [
    ...COMMON,
    "findPatient",
    "registerPatient",
    "registerProfessional",
    "listMyAgenda",
    "getNextPatient",
    "scheduleAppointment",
    "cancelAppointment",
    "rescheduleAppointment",
    "markAttended",
    "markNoShow",
    "createPrescriptionRenewal",
    "sendPatientMessage",
    "refundInvoice",
    "listCatalog",
    "getProviderSchedule",
    "setProviderSchedule",
    "setConsultationFee",
    "addCatalogItem",
    "getDailyReport",
    "checkStock",
    "addStock",
    "removeStock",
    "closeDay",
  ],
  paciente: [
    ...COMMON,
    "listOrganizations",
    "joinOrganization",
    "getMyVisitStatus",
    "changeMyVisitTime",
    "scheduleAppointment",
    "cancelAppointment",
    "rescheduleAppointment",
  ],
};
