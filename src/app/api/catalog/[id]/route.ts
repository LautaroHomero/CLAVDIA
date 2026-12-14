import { updateCatalogItem } from "@/lib/domain/billing";
import { actorOr401, bodyOf, respond } from "../_http";

/** Edita una práctica o producto: `{ name?, amount?, active?, stockItemId?, durationMinutes?, patientBookable? }`. Un cambio de importe queda en el historial. */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const actor = await actorOr401(req);
  if (actor instanceof Response) return actor;
  const b = await bodyOf<{
    name: string;
    amount: number;
    active: boolean;
    stockItemId: string | null;
    durationMinutes: number | null;
    patientBookable: boolean;
  }>(req);
  return respond(await updateCatalogItem(actor, (await ctx.params).id, b));
}
