import { actorFromRequest } from "@/lib/auth/actor";
import {
  getOrganization,
  getPatient,
  getProvider,
  getSlot,
  joinPatientOrg,
  patientInOrg,
} from "@/lib/db/repo";
import { PATIENT_BOOKING_OFF_MESSAGE, patientCanBook, resolveBookingItem } from "@/lib/domain/booking-policy";
import { startBookingDeposit } from "@/lib/domain/payments";
import { bookAppointment } from "@/lib/domain/scheduling";
import type { Actor } from "@/lib/domain/types";

interface BookBody {
  slotId?: string;
  reason?: string;
  patientId?: string;
  organizationId?: string;
  /** Práctica del catálogo; sin ella se deduce del motivo. */
  itemId?: string;
}

/**
 * Resolve which organization a patient booking targets: one of theirs, or — for a clinic found
 * through the search — any clinic with online booking open (the patient is registered on booking).
 */
async function resolvePatientOrgId(actor: Actor, requested?: string): Promise<string | { error: string }> {
  const orgs = actor.orgs ?? [];
  if (requested) {
    const hit = orgs.find((o) => o.id === requested);
    if (hit) return hit.id;
    if (await patientCanBook(requested)) return requested;
    return { error: PATIENT_BOOKING_OFF_MESSAGE };
  }
  if (orgs.length === 0) return { error: "Elegí un consultorio para reservar." };
  return orgs.length === 1 ? orgs[0].id : { error: "Indicá en qué consultorio querés el turno." };
}

/** Manual booking (patient self-service, or reception / doctor for a patient). */
export async function POST(req: Request) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ ok: false, error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });

  const body = (await req.json()) as BookBody;
  const slotId = body.slotId?.trim();
  const reason = body.reason?.trim() || "Consulta";
  if (!slotId) return Response.json({ ok: false, error: "Falta el horario." }, { status: 400 });

  const slot = await getSlot(slotId);
  if (!slot) return Response.json({ ok: false, error: "Ese horario no existe." }, { status: 404 });
  if (slot.taken) return Response.json({ ok: false, error: "Ese horario ya fue tomado." }, { status: 409 });

  let organizationId: string;
  let patientId: string;

  if (actor.role === "paciente") {
    if (!actor.patientId) {
      return Response.json({ ok: false, error: "Ficha no encontrada." }, { status: 400 });
    }
    const resolved = await resolvePatientOrgId(actor, body.organizationId);
    if (typeof resolved !== "string") {
      return Response.json({ ok: false, error: resolved.error }, { status: 400 });
    }
    organizationId = resolved;
    patientId = actor.patientId;

    if ((await getProvider(slot.providerId))?.organizationId !== organizationId) {
      return Response.json({ ok: false, error: "Ese horario no es de ese consultorio." }, { status: 400 });
    }
    if (!(await patientCanBook(organizationId, slot.providerId))) {
      return Response.json({ ok: false, error: PATIENT_BOOKING_OFF_MESSAGE }, { status: 403 });
    }
    if (!(await patientInOrg(patientId, organizationId))) await joinPatientOrg(patientId, organizationId);
  } else {
    organizationId = actor.activeOrg?.id ?? "";
    if (!organizationId) {
      return Response.json({ ok: false, error: "Elegí un consultorio para seguir." }, { status: 400 });
    }
    patientId = body.patientId?.trim() ?? "";
    if (!patientId || !(await getPatient(patientId))) {
      return Response.json({ ok: false, error: "Indicá un paciente válido." }, { status: 400 });
    }
    if (!(await patientInOrg(patientId, organizationId))) {
      return Response.json(
        { ok: false, error: "Ese paciente no está registrado en este consultorio." },
        { status: 400 },
      );
    }
    // El horario tiene que ser de un profesional de ESTE consultorio (si no, el turno quedaría cruzado).
    if ((await getProvider(slot.providerId))?.organizationId !== organizationId) {
      return Response.json({ ok: false, error: "Ese horario no es de este consultorio." }, { status: 400 });
    }
    if (
      actor.role === "medico" &&
      actor.activeOrg?.providerId &&
      slot.providerId !== actor.activeOrg.providerId
    ) {
      return Response.json({ ok: false, error: "Ese horario no es de tu agenda." }, { status: 403 });
    }
  }

  const resolved = await resolveBookingItem({
    orgId: organizationId,
    providerId: slot.providerId,
    itemId: body.itemId?.trim() || undefined,
    reason,
    forPatient: actor.role === "paciente",
  });
  if (!resolved.ok) return Response.json({ ok: false, error: resolved.error }, { status: 403 });

  const res = await bookAppointment({
    organizationId,
    patientId,
    slotId,
    reason,
    createdVia: "front-desk",
    itemId: resolved.item?.id,
    // Si el paciente reserva solo y el consultorio pide seña, se avisa recién al pagar.
    notify: actor.role !== "paciente",
  });
  if (!res.ok) return Response.json(res, { status: 409 });

  let deposit: { payUrl: string | null; amount: number; holdUntil: string | null } = { payUrl: null, amount: 0, holdUntil: null };
  if (actor.role === "paciente") {
    const d = await startBookingDeposit(res.appointment, actor.name);
    if (!d.ok) return Response.json({ ok: false, error: `No pudimos generar el pago de la seña. ${d.error}` }, { status: d.status });
    deposit = { payUrl: d.payUrl, amount: d.amount, holdUntil: d.holdUntil };
  }

  const [provider, org] = await Promise.all([
    getProvider(res.appointment.providerId),
    getOrganization(organizationId),
  ]);
  return Response.json({
    ok: true,
    appointment: {
      id: res.appointment.id,
      start: res.appointment.start,
      reason: res.appointment.reason,
      provider: provider?.name,
      organization: org?.name,
    },
    price: res.price,
    // Seña online: hay que pagarla antes de `holdUntil` o el horario se libera.
    deposit,
  });
}
