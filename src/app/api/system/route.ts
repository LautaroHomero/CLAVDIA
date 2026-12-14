import { actorFromRequest } from "@/lib/auth/actor";
import { todayIso } from "@/lib/domain/clock";
import {
  getAppointmentsForPatient,
  getOrganization,
  getPatient,
  getProvider,
  getProviderSettings,
  getPatientNames,
  getProviderNames,
  providerSettingsMap,
  listAppointments,
  listChangeRequests,
  listProviders,
} from "@/lib/db/repo";
import { changeRequestView, manageFlags } from "@/lib/domain/appointment-view";

function dayLabel(date: string): string {
  const d = new Date(`${date}T12:00:00`);
  const s = d.toLocaleDateString("es-AR", { weekday: "long", day: "2-digit", month: "2-digit" });
  return date === todayIso() ? `Hoy · ${s}` : s;
}

function groupByDate<T>(rows: { date: string; item: T }[]): { date: string; label: string; items: T[] }[] {
  const map = new Map<string, T[]>();
  for (const r of rows) {
    if (!map.has(r.date)) map.set(r.date, []);
    map.get(r.date)!.push(r.item);
  }
  return [...map.entries()].map(([date, items]) => ({ date, label: dayLabel(date), items }));
}

/**
 * Data for the plain "Sistema" view (no agent). Staff get the org-wide calendar
 * plus the consultorio + professionals; patients get their calendar + their
 * ficha. Every calendar item now carries the ids + `manage` flags the manual
 * appointment controls need.
 */
export async function GET(req: Request) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });

  if (actor.role === "paciente" && actor.patientId) {
    const p = await getPatient(actor.patientId);
    if (!p) return Response.json({ error: "Ficha no encontrada." }, { status: 404 });

    const orgIds = actor.orgs.map((o) => o.id);
    const multiOrg = actor.orgs.length > 1;
    const mine = (await getAppointmentsForPatient(actor.patientId, orgIds)).filter((a) => a.status !== "cancelled");
    // Próximos (todos) + los últimos 5 ya cerrados (atendidos o ausentes), para la sección «Anteriores» de la pestaña Turnos.
    const upcoming = mine.filter((a) => a.start.slice(0, 10) >= todayIso());
    const past = mine
      .filter((a) => a.start.slice(0, 10) < todayIso() && (a.status === "completed" || a.status === "no-show"))
      .sort((x, y) => y.start.localeCompare(x.start))
      .slice(0, 5);
    const appts = [...past, ...upcoming];
    const rows = await Promise.all(
      appts.map(async (a) => {
        const prov = await getProvider(a.providerId);
        const org = await getOrganization(a.organizationId);
        const orgName = org?.name ?? "";
        return {
          date: a.start.slice(0, 10),
          item: {
            time: a.start.slice(11, 16),
            who: prov ? `${prov.name} · ${prov.specialty}` : a.providerId,
            reason: multiOrg ? `${a.reason} · ${orgName}` : a.reason,
            status: a.status,
            appointmentId: a.id,
            providerId: a.providerId,
            organizationId: a.organizationId,
            startIso: a.start,
            manage: await manageFlags(actor, a),
          },
        };
      }),
    );

    // Un pedido sobre un turno que ya no está agendado no se muestra (quedó sin objeto).
    const changeRequests = (
      await Promise.all(
        (await listChangeRequests({ patientId: actor.patientId, status: "pending" })).map(changeRequestView),
      )
    ).filter((r) => r.appointmentStatus === "scheduled");

    return Response.json({
      role: "paciente",
      profile: {
        fullName: p.fullName,
        dni: p.dni,
        dateOfBirth: p.dateOfBirth,
        coverage: p.coverage,
        phone: p.phone,
        email: p.email,
        allergies: p.allergies,
        activeConditions: p.activeConditions,
        medications: p.medications.map((m) => ({ name: m.name, dose: m.dose, chronic: m.chronic })),
        orgs: actor.orgs.map((o) => o.name),
      },
      orgs: actor.orgs.map((o) => ({ id: o.id, name: o.name })),
      calendar: { title: "Mis turnos", days: groupByDate(rows) },
      changeRequests,
    });
  }

  // staff (medico / recepcion) — scoped to the active organization
  const orgId = actor.activeOrg?.id;
  const myProviderId = actor.role === "medico" ? actor.activeOrg?.providerId : undefined;
  // Las cinco lecturas independientes salen juntas (un solo viaje a la base de ancho, no cinco seguidos).
  const [org, providers, allAppts, changeRequestsRaw, mySettings] = await Promise.all([
    orgId ? getOrganization(orgId) : undefined,
    orgId ? listProviders(orgId) : [],
    // El médico ve su agenda (igual que en Calendario), no la de sus colegas.
    orgId ? listAppointments(orgId, myProviderId ? { providerId: myProviderId } : {}) : [],
    myProviderId
      ? listChangeRequests({ providerId: myProviderId, status: "pending" })
      : orgId
        ? listChangeRequests({ organizationId: orgId, status: "pending" })
        : [],
    myProviderId ? getProviderSettings(myProviderId) : null,
  ]);
  const staffAppts = allAppts.filter((a) => a.start.slice(0, 10) >= todayIso());
  // Todo en bloque: una consulta por tipo de dato en vez de varias por turno.
  const [patients, providerNames, settings] = await Promise.all([
    getPatientNames(staffAppts.map((a) => a.patientId)),
    getProviderNames(staffAppts.map((a) => a.providerId)),
    providerSettingsMap(staffAppts.map((a) => a.providerId)),
  ]);
  const rows = await Promise.all(
    staffAppts.map(async (a) => {
      const patient = patients.get(a.patientId);
      const provider = providerNames.get(a.providerId);
      const birthday = Boolean(patient && patient.dateOfBirth.slice(5) === a.start.slice(5, 10));
      const manage = await manageFlags(actor, a, settings.get(a.providerId));
      return {
        date: a.start.slice(0, 10),
        item: {
          time: a.start.slice(11, 16),
          who: patient?.fullName ?? a.patientId,
          provider: provider ?? a.providerId,
          reason: a.reason,
          status: a.status,
          birthday,
          appointmentId: a.id,
          providerId: a.providerId,
          organizationId: a.organizationId,
          startIso: a.start,
          manage,
        },
      };
    }),
  );

  const changeRequests = (await Promise.all(changeRequestsRaw.map(changeRequestView))).filter(
    (r) => r.appointmentStatus === "scheduled",
  );

  return Response.json({
    role: "staff",
    organization: org
      ? { name: org.name, address: org.address, city: org.city, hours: org.hours, phone: org.phone }
      : null,
    me: {
      userId: actor.userId,
      name: actor.name,
      role: actor.role,
      specialty: actor.activeOrg?.specialty ?? null,
      providerId: actor.activeOrg?.providerId ?? null,
      canAdmin: Boolean(actor.activeOrg?.canAdmin),
    },
    providers: providers.map((p) => ({
      id: p.id,
      name: p.name,
      specialty: p.specialty,
      roomLabel: p.roomLabel,
      active: p.active,
    })),
    calendar: { title: org ? `Agenda · ${org.name}` : "Agenda", days: groupByDate(rows) },
    providerSettings: mySettings,
    changeRequests,
  });
}
