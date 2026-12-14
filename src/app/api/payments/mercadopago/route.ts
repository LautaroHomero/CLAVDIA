import { disconnect } from "@/lib/domain/payments";
import { actorOr401, respond } from "../../catalog/_http";

/** Solo admin: desconecta la cuenta de Mercado Pago del consultorio. */
export async function DELETE(req: Request) {
  const actor = await actorOr401(req);
  if (actor instanceof Response) return actor;
  return respond(await disconnect(actor));
}
