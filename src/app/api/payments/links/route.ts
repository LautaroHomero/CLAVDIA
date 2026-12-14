import { createPaymentLink, pendingLinks } from "@/lib/domain/payments";
import type { ChargeInput } from "@/lib/domain/charges";
import { actorOr401, bodyOf, respond } from "../../catalog/_http";

/** Links de Mercado Pago pendientes de pago. */
export async function GET(req: Request) {
  const actor = await actorOr401(req);
  if (actor instanceof Response) return actor;
  return respond(await pendingLinks(actor));
}

/** Arma un link de pago con el mismo formato que un cobro: `{ kind?, appointmentId?, patientId?, providerId?, lines }`. */
export async function POST(req: Request) {
  const actor = await actorOr401(req);
  if (actor instanceof Response) return actor;
  const b = await bodyOf<ChargeInput>(req);
  return respond(await createPaymentLink(actor, { kind: b.kind, appointmentId: b.appointmentId, patientId: b.patientId, providerId: b.providerId, lines: b.lines ?? [] }));
}
