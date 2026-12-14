import { actorFromRequest } from "@/lib/auth/actor";
import { listBookableItems } from "@/lib/db/billing-repo";
import { acceptedFor } from "@/lib/domain/insurance";
import { checkCoverage, type CoverageCheck } from "@/lib/domain/insurance-match";
import {
  getAppointmentsForPatient,
  getPatient,
  getOrganization,
  listOpenSlotsByProvider,
  listOrganizations,
  listProviders,
  providerBookingOverrides,
} from "@/lib/db/repo";
import { todayIso } from "@/lib/domain/clock";
import { effectivePatientBooking } from "@/lib/domain/booking-policy";

const MAX_ORGS = 20;
const SLOTS_PER_PROVIDER = 5;
// Con un consultorio elegido se traen horarios de varios días para armar la tira de días.
const SLOTS_PER_PROVIDER_ORG = 60;

const norm = (s: string) =>
  s.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

/**
 * Búsqueda del paciente: ¿dónde y cuándo puedo hacerme esta práctica / ver a esta especialidad?
 * `?item=` (nombre de la práctica) `&specialty=` `&city=` `&date=YYYY-MM-DD`.
 * `?mine=1` devuelve solo los consultorios del paciente (con su último turno), sin horarios.
 * `?organizationId=` limita la búsqueda a ese consultorio (misma política de reserva).
 * `?directory=1&q=` lista consultorios con reserva abierta (nombre, zona o especialidad), sin horarios.
 *
 * Solo recorre consultorios con la reserva por pacientes habilitada, y dentro de ellos solo
 * profesionales y prácticas que el paciente puede reservar (política de la clínica + override del
 * profesional + `patient_bookable`). Cada consultorio se resuelve con pocas consultas, todas
 * filtradas por `organization_id`, y los consultorios van en paralelo.
 */
export async function GET(req: Request) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "No autenticado." }, { status: 401 });
  if (actor.role !== "paciente") {
    return Response.json({ error: "La búsqueda es para pacientes; el personal usa la agenda." }, { status: 403 });
  }

  const q = new URL(req.url).searchParams;
  const item = norm(q.get("item") ?? "");
  const specialty = norm(q.get("specialty") ?? "");
  const city = norm(q.get("city") ?? "");
  const date = q.get("date") ?? undefined;
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return Response.json({ error: "Fecha inválida (YYYY-MM-DD)." }, { status: 400 });
  }

  // La cobertura del paciente, para decirle en cada consultorio y profesional si la atienden.
  const me = actor.patientId ? await getPatient(actor.patientId) : undefined;
  const coverageAt = async (orgId: string) => {
    const accepted = me ? await acceptedFor(orgId) : [];
    return (providerId: string | null): CoverageCheck | null =>
      me ? checkCoverage(accepted, providerId, { insurerId: me.insurerId ?? null, coverage: me.coverage }) : null;
  };

  if (q.get("mine") === "1") {
    const orgIds = actor.orgs.map((o) => o.id);
    const appts = actor.patientId ? await getAppointmentsForPatient(actor.patientId, orgIds) : [];
    const mine = await Promise.all(
      actor.orgs.map(async (o) => {
        const org = await getOrganization(o.id);
        const last = appts
          .filter((a) => a.organizationId === o.id && a.status === "completed" && a.start.slice(0, 10) < todayIso())
          .map((a) => a.start)
          .sort()
          .pop();
        return {
          organizationId: o.id,
          name: org?.name ?? o.name,
          address: org?.address ?? "",
          city: org?.city ?? "",
          bookable: org?.patientBooking === "open",
          lastVisit: last ? last.slice(0, 10) : null,
        };
      }),
    );
    return Response.json({ mine });
  }

  // Directorio: consultorios con reserva online abierta que coinciden por nombre, zona o especialidad.
  // Sin horarios — es para elegir dónde; los horarios se piden después con `organizationId`.
  if (q.get("directory") === "1") {
    const term = norm(q.get("q") ?? "");
    const mineIds = new Set(actor.orgs.map((o) => o.id));
    const open = (await listOrganizations()).filter((o) => o.patientBooking === "open");
    const rows = await Promise.all(
      open.map(async (o) => {
        const specialties = [
          ...new Set((await listProviders(o.id, { activeOnly: true })).map((p) => p.specialty).filter(Boolean)),
        ];
        const hay = norm([o.name, o.city, o.address, ...specialties].join(" "));
        if (term && !hay.includes(term)) return null;
        if (specialties.length === 0) return null;
        return {
          organizationId: o.id,
          name: o.name,
          address: o.address,
          city: o.city,
          specialties,
          mine: mineIds.has(o.id),
          coverage: (await coverageAt(o.id))(null),
        };
      }),
    );
    return Response.json({ directory: rows.filter((r) => r !== null).slice(0, MAX_ORGS) });
  }

  const onlyOrg = q.get("organizationId");
  const orgs = (await listOrganizations())
    .filter((o) => o.patientBooking === "open" && (!city || norm(o.city).includes(city)) && (!onlyOrg || o.id === onlyOrg))
    .slice(0, MAX_ORGS);

  const perOrg = await Promise.all(
    orgs.map(async (org) => {
      const providers = (await listProviders(org.id, { activeOnly: true })).filter(
        (p) => !specialty || norm(p.specialty).includes(specialty),
      );
      if (providers.length === 0) return null;
      const ids = providers.map((p) => p.id);
      const [overrides, allItems, coverageFor] = await Promise.all([
        providerBookingOverrides(ids),
        listBookableItems(org.id, { patientOnly: true }),
        coverageAt(org.id),
      ]);

      // Profesionales que la política deja abiertos y práctica(s) que atienden.
      const candidates = providers
        .filter((p) => effectivePatientBooking(org.patientBooking, overrides.get(p.id) ?? null) === "open")
        .map((p) => ({
          provider: p,
          items: allItems.filter((i) => (!i.providerId || i.providerId === p.id) && (!item || norm(i.name).includes(item))),
        }))
        .filter((c) => c.items.length > 0);
      if (candidates.length === 0) return null;

      // Con una práctica puntual, solo horarios donde entra completa (slots seguidos); si varias
      // coinciden, la más larga manda para no ofrecer un horario donde alguna no entre.
      const minMinutes = item
        ? Math.max(0, ...candidates.flatMap((c) => c.items.map((i) => i.durationMinutes ?? 0))) || undefined
        : undefined;
      const slots = await listOpenSlotsByProvider(
        org.id,
        candidates.map((c) => c.provider.id),
        { date, minMinutes, perProvider: onlyOrg ? SLOTS_PER_PROVIDER_ORG : SLOTS_PER_PROVIDER },
      );

      const result = candidates
        .filter((c) => (slots.get(c.provider.id) ?? []).length > 0)
        .map((c) => ({
          providerId: c.provider.id,
          name: c.provider.name,
          specialty: c.provider.specialty,
          coverage: coverageFor(c.provider.id),
          items: c.items.map((i) => ({
            itemId: i.id,
            name: i.name,
            amount: i.amount,
            durationMinutes: i.durationMinutes,
          })),
          slots: (slots.get(c.provider.id) ?? []).map((s) => ({
            slotId: s.id,
            start: s.start,
            durationMinutes: s.durationMinutes,
          })),
        }));
      return result.length === 0
        ? null
        : { organizationId: org.id, name: org.name, address: org.address, city: org.city, providers: result };
    }),
  );

  const results = perOrg.filter((r): r is NonNullable<typeof r> => r !== null);
  return Response.json({ count: results.length, results });
}
