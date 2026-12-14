import { connectUrl } from "@/lib/domain/payments";
import { actorOr401 } from "../../../catalog/_http";

/** Solo admin: lleva a Mercado Pago para autorizar a Klavdia a cobrar con la cuenta del consultorio. */
export async function GET(req: Request) {
  const actor = await actorOr401(req);
  if (actor instanceof Response) return actor;
  const r = connectUrl(actor);
  if (!r.ok) return Response.redirect(new URL(`/?mp=error&msg=${encodeURIComponent(r.error)}`, req.url), 303);
  return Response.redirect(r.url, 303);
}
