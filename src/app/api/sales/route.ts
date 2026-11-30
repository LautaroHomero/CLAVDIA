import { recordSale, salesList } from "@/lib/domain/billing";
import { actorOr401, bodyOf, respond } from "../prices/_http";

/** Ventas de un rango: `?from=AAAA-MM-DD&to=AAAA-MM-DD` (por defecto, hoy). */
export async function GET(req: Request) {
  const actor = await actorOr401(req);
  if (actor instanceof Response) return actor;
  const q = new URL(req.url).searchParams;
  return respond(await salesList(actor, q.get("from") ?? undefined, q.get("to") ?? undefined, Number(q.get("limit")) || 200));
}

/** Registra una venta al precio vigente: `{ itemId, quantity?, patientId?, providerId?, note? }`. */
export async function POST(req: Request) {
  const actor = await actorOr401(req);
  if (actor instanceof Response) return actor;
  const b = await bodyOf<{ itemId: string; quantity: number; patientId: string; providerId: string; note: string }>(req);
  return respond(await recordSale(actor, { itemId: b.itemId ?? "", quantity: b.quantity, patientId: b.patientId, providerId: b.providerId, note: b.note }));
}
