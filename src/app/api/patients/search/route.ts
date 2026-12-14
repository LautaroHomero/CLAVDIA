import { actorFromRequest } from "@/lib/auth/actor";
import { lastAppointmentStarts, searchPatients } from "@/lib/db/repo";
import { todayIso } from "@/lib/domain/clock";

/** "hoy 10:30", "hace 2 sem." — cuándo fue el último turno. */
function lastVisitLabel(start: string | undefined, today: string): string {
  if (!start) return "";
  const days = Math.round((Date.parse(today) - Date.parse(start.slice(0, 10))) / 86_400_000);
  if (days <= 0) return `hoy ${start.slice(11, 16)}`;
  if (days === 1) return "ayer";
  if (days < 7) return `hace ${days} días`;
  if (days < 30) return `hace ${Math.floor(days / 7)} sem.`;
  if (days < 365) return days < 60 ? "hace 1 mes" : `hace ${Math.floor(days / 30)} meses`;
  return days < 730 ? "hace 1 año" : `hace ${Math.floor(days / 365)} años`;
}

/**
 * Staff-only patient list for the "Sistema" view. With no `q` it returns every
 * patient of the active organization; with `q` it filters by name, DNI, email,
 * phone or id.
 */
export async function GET(req: Request) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  if (actor.role === "paciente") {
    return Response.json({ error: "Solo personal del consultorio." }, { status: 403 });
  }
  const orgId = actor.activeOrg?.id;
  if (!orgId) return Response.json({ error: "Elegí un consultorio para seguir." }, { status: 400 });

  const q = (new URL(req.url).searchParams.get("q") ?? "").trim();
  const all = await searchPatients(orgId, q);
  const shown = all.slice(0, 200);
  const last = await lastAppointmentStarts(orgId, shown.map((p) => p.id), todayIso());
  const today = todayIso();
  const matches = shown.map((p) => ({
    patientId: p.id,
    fullName: p.fullName,
    dni: p.dni,
    phone: p.phone,
    email: p.email,
    coverage: p.coverage,
    lastVisit: lastVisitLabel(last.get(p.id), today),
  }));
  return Response.json({ count: all.length, shown: matches.length, matches });
}
