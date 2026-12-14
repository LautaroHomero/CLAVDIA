import { actorOr401, respond } from "@/app/api/catalog/_http";
import { coverageForBooking } from "@/lib/domain/insurance";

/** `?patientId=&providerId=`: al dar un turno, ¿este profesional atiende la cobertura del paciente? */
export async function GET(req: Request) {
  const actor = await actorOr401(req);
  if (actor instanceof Response) return actor;
  const q = new URL(req.url).searchParams;
  const patientId = q.get("patientId");
  if (!patientId) return Response.json({ ok: false, error: "Falta el paciente." }, { status: 400 });
  return respond(await coverageForBooking(actor, patientId, q.get("providerId")));
}
