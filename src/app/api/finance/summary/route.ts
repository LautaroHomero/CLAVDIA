import { financeOverview } from "@/lib/domain/billing";
import { actorOr401, respond } from "../../prices/_http";

/** Solo admin. Ingresos entre `from` y `to` (AAAA-MM-DD), agrupados `by=day|month`. */
export async function GET(req: Request) {
  const actor = await actorOr401(req);
  if (actor instanceof Response) return actor;
  const q = new URL(req.url).searchParams;
  return respond(
    await financeOverview(actor, {
      from: q.get("from") ?? undefined,
      to: q.get("to") ?? undefined,
      by: q.get("by") === "month" ? "month" : "day",
    }),
  );
}
