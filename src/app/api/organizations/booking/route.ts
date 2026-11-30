import { actorFromRequest } from "@/lib/auth/actor";
import { getOrganization, setOrgPatientBooking } from "@/lib/db/repo";
import type { PatientBooking } from "@/lib/domain/types";

/**
 * ¿Los pacientes reservan turnos por su cuenta en el consultorio activo?
 * Lo ve cualquier integrante del staff; solo lo cambia quien administra.
 */
async function staffOrg(req: Request): Promise<{ orgId: string; canAdmin: boolean } | Response> {
  const actor = await actorFromRequest(req);
  if (!actor || actor.role === "paciente" || !actor.activeOrg) {
    return Response.json({ ok: false, error: "No autorizado." }, { status: 401 });
  }
  return { orgId: actor.activeOrg.id, canAdmin: actor.activeOrg.canAdmin };
}

export async function GET(req: Request) {
  const s = await staffOrg(req);
  if (s instanceof Response) return s;
  const org = await getOrganization(s.orgId);
  return Response.json({ ok: true, patientBooking: org?.patientBooking ?? "off", canAdmin: s.canAdmin });
}

/** Body `{ patientBooking: "off" | "open" }`. */
export async function PATCH(req: Request) {
  const s = await staffOrg(req);
  if (s instanceof Response) return s;
  if (!s.canAdmin) {
    return Response.json({ ok: false, error: "Solo un administrador puede cambiar esto." }, { status: 403 });
  }
  const body = (await req.json().catch(() => ({}))) as { patientBooking?: string };
  if (body.patientBooking !== "off" && body.patientBooking !== "open") {
    return Response.json({ ok: false, error: "Valor inválido para patientBooking." }, { status: 400 });
  }
  await setOrgPatientBooking(s.orgId, body.patientBooking as PatientBooking);
  return Response.json({ ok: true, patientBooking: body.patientBooking });
}
