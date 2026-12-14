import { actorFromRequest } from "@/lib/auth/actor";
import { listWaitlistForPatient, setWaitlistStatus } from "@/lib/db/journey-repo";
import { joinWaitlist } from "@/lib/domain/patient-journey";

/** Lista de espera del paciente: "avisame si se libera algo antes". Solo el propio paciente. */
export async function GET(req: Request) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  if (actor.role !== "paciente" || !actor.patientId) return Response.json({ error: "Solo para pacientes." }, { status: 403 });
  return Response.json({ entries: await listWaitlistForPatient(actor.patientId) });
}

/** POST { organizationId, providerId?, appointmentId?, beforeDate? } */
export async function POST(req: Request) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
  if (!str(b.organizationId)) return Response.json({ error: "Indicá el consultorio." }, { status: 400 });
  const r = await joinWaitlist(actor, {
    organizationId: str(b.organizationId)!,
    providerId: str(b.providerId),
    appointmentId: str(b.appointmentId),
    beforeDate: str(b.beforeDate),
  });
  return r.ok ? Response.json({ message: r.message }) : Response.json({ error: r.error }, { status: 400 });
}

/** DELETE ?id= — salir de la lista. */
export async function DELETE(req: Request) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  if (actor.role !== "paciente" || !actor.patientId) return Response.json({ error: "Solo para pacientes." }, { status: 403 });
  const id = new URL(req.url).searchParams.get("id") ?? "";
  const mine = (await listWaitlistForPatient(actor.patientId)).some((w) => w.id === id);
  if (!mine) return Response.json({ error: "No lo encontramos. Puede que ya no exista; actualizá la pantalla." }, { status: 404 });
  await setWaitlistStatus(id, "cancelled");
  return Response.json({ ok: true });
}
