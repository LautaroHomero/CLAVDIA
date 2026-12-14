import { patientDepositLink } from "@/lib/domain/payments";
import { actorOr401, respond } from "../../../catalog/_http";

/** Paciente: el link para pagar la seña de un turno que sigue retenido. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const actor = await actorOr401(req);
  if (actor instanceof Response) return actor;
  return respond(await patientDepositLink(actor, (await ctx.params).id));
}
