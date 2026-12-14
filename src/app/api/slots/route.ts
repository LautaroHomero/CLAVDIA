import { actorFromRequest } from "@/lib/auth/actor";
import { getCatalogItem } from "@/lib/db/billing-repo";
import { listOpenSlots, listProviders, providerBookingOverrides } from "@/lib/db/repo";
import { PATIENT_BOOKING_OFF_MESSAGE, effectivePatientBooking, patientCanBook } from "@/lib/domain/booking-policy";

/** Open slots for the manual booking / reschedule pickers. */
export async function GET(req: Request) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });

  const url = new URL(req.url);
  const requestedOrg = url.searchParams.get("organizationId") ?? undefined;
  const date = url.searchParams.get("date") ?? undefined;
  let providerId = url.searchParams.get("providerId") ?? undefined;

  let orgId: string | undefined;
  if (actor.role === "paciente") {
    const orgs = actor.orgs.map((o) => o.id);
    orgId = requestedOrg && orgs.includes(requestedOrg) ? requestedOrg : orgs.length === 1 ? orgs[0] : undefined;
    if (!orgId) return Response.json({ error: "Indicá el consultorio." }, { status: 400 });
  } else {
    orgId = actor.activeOrg?.id;
    if (!orgId) return Response.json({ error: "Elegí un consultorio para seguir." }, { status: 400 });
    if (actor.role === "medico" && actor.activeOrg?.providerId) providerId = actor.activeOrg.providerId;
  }

  const isPatient = actor.role === "paciente";
  if (isPatient && !(await patientCanBook(orgId))) {
    return Response.json({ count: 0, slots: [], bookingDisabled: true, message: PATIENT_BOOKING_OFF_MESSAGE });
  }
  // Con una práctica elegida, solo los horarios donde entra completa (slots libres seguidos).
  const itemId = url.searchParams.get("itemId");
  const item = itemId ? await getCatalogItem(orgId, itemId) : undefined;
  if (itemId && !item) return Response.json({ error: "Práctica no encontrada." }, { status: 404 });
  if (isPatient && item && !item.patientBookable) {
    return Response.json({ count: 0, slots: [], message: `"${item.name}" la agenda recepción.` });
  }
  const [openSlots, providers] = await Promise.all([
    listOpenSlots(orgId, { providerId, date, minMinutes: item?.durationMinutes ?? undefined }),
    listProviders(orgId),
  ]);
  // Política por profesional: una sola consulta para todos, no una por horario.
  // (La clínica ya se verificó arriba: si llegamos acá, está en 'open'.)
  const overrides = isPatient
    ? await providerBookingOverrides([...new Set(openSlots.map((s) => s.providerId))])
    : new Map<string, "off" | "open" | null>();
  const filtered = openSlots
    .filter((s) => !isPatient || effectivePatientBooking("open", overrides.get(s.providerId) ?? null) === "open")
    .slice(0, 60);
  const byId = new Map(providers.map((p) => [p.id, p]));
  const slots = filtered.map((s) => {
    const provider = byId.get(s.providerId);
    return {
      slotId: s.id,
      start: s.start,
      durationMinutes: s.durationMinutes,
      providerId: s.providerId,
      provider: provider?.name ?? s.providerId,
      specialty: provider?.specialty,
    };
  });

  return Response.json({ count: slots.length, slots });
}
