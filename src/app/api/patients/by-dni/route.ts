import { actorFromRequest } from "@/lib/auth/actor";
import { audit } from "@/lib/audit";
import { getPatientByDni, patientInOrg } from "@/lib/db/repo";
import { DNI_INVALID_ERROR, dniLooksValid } from "@/lib/domain/patients";

/**
 * Staff-only lookup used by the "Sistema" alta form to be DNI-first: before
 * asking for the rest of the ficha, check whether this DNI already has one
 * (global lookup — a patient's ficha is shared across organizaciones).
 */
export async function GET(req: Request) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  if (actor.role === "paciente") {
    return Response.json({ error: "Solo personal del consultorio." }, { status: 403 });
  }

  const dni = (new URL(req.url).searchParams.get("dni") ?? "").trim();
  if (!dni) return Response.json({ error: "Indicá el DNI." }, { status: 400 });
  if (!dniLooksValid(dni)) return Response.json({ error: DNI_INVALID_ERROR }, { status: 400 });

  const patient = await getPatientByDni(dni);
  if (!patient) return Response.json({ ok: true, exists: false, patient: null });
  // La ficha es global, pero los datos de alguien que todavía no es paciente de ESTE consultorio
  // no se muestran completos: solo iniciales enmascaradas para confirmar con la persona presente.
  const inOrg = Boolean(actor.activeOrg && (await patientInOrg(patient.id, actor.activeOrg.id)));
  await audit({ action: "patient.lookup_dni", actor, resourceType: "patient", resourceId: patient.id, patientId: patient.id, detail: inOrg ? "en el consultorio" : "de otro consultorio", req });
  const mask = (name: string) =>
    name
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => `${w.slice(0, 2)}${"*".repeat(Math.max(1, w.length - 2))}`)
      .join(" ");
  return Response.json({
    ok: true,
    exists: true,
    inOrg,
    patient: {
      patientId: patient.id,
      fullName: inOrg ? patient.fullName : mask(patient.fullName),
      dni: patient.dni,
      coverage: inOrg ? patient.coverage : "",
    },
  });
}
