import { createPrice, listPrices, type PriceKind } from "@/lib/domain/billing";
import { actorOr401, bodyOf, respond } from "./_http";

/** Lista de precios del consultorio. `?all=1` incluye los dados de baja. */
export async function GET(req: Request) {
  const actor = await actorOr401(req);
  if (actor instanceof Response) return actor;
  return respond(await listPrices(actor, { includeInactive: new URL(req.url).searchParams.get("all") === "1" }));
}

/** Alta: `{ kind: "consulta"|"tratamiento"|"producto", name, amount, providerId?, stockItemId? }`. */
export async function POST(req: Request) {
  const actor = await actorOr401(req);
  if (actor instanceof Response) return actor;
  const b = await bodyOf<{ kind: PriceKind; name: string; amount: number; providerId: string; stockItemId: string }>(req);
  return respond(
    await createPrice(actor, { kind: b.kind as PriceKind, name: b.name ?? "", amount: b.amount as number, providerId: b.providerId, stockItemId: b.stockItemId }),
  );
}
