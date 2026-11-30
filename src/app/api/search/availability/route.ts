import { actorFromRequest } from "@/lib/auth/actor";
import { listBookableItems } from "@/lib/db/billing-repo";
import { listOpenSlotsByProvider, listOrganizations, listProviders, providerBookingOverrides } from "@/lib/db/repo";
import { effectivePatientBooking } from "@/lib/domain/booking-policy";

const MAX_ORGS = 20;
const SLOTS_PER_PROVIDER = 5;

const norm = (s: string) =>
  s.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

/**
 * Búsqueda del paciente: ¿dónde y cuándo puedo hacerme esta práctica / ver a esta especialidad?
 * `?item=` (nombre de la práctica) `&specialty=` `&city=` `&date=YYYY-MM-DD`.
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

  const orgs = (await listOrganizations())
    .filter((o) => o.patientBooking === "open" && (!city || norm(o.city).includes(city)))
    .slice(0, MAX_ORGS);

  const perOrg = await Promise.all(
    orgs.map(async (org) => {
      const providers = (await listProviders(org.id, { activeOnly: true })).filter(
        (p) => !specialty || norm(p.specialty).includes(specialty),
      );
      if (providers.length === 0) return null;
      const ids = providers.map((p) => p.id);
      const [overrides, allItems] = await Promise.all([
        providerBookingOverrides(ids),
        listBookableItems(org.id, { patientOnly: true }),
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
        { date, minMinutes, perProvider: SLOTS_PER_PROVIDER },
      );

      const result = candidates
        .filter((c) => (slots.get(c.provider.id) ?? []).length > 0)
        .map((c) => ({
          providerId: c.provider.id,
          name: c.provider.name,
          specialty: c.provider.specialty,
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
