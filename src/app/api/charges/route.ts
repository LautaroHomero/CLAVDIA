import { chargesList, createCharge, type ChargeKind, type ChargeMethod, type LineInput } from "@/lib/domain/charges";
import { actorOr401, bodyOf, respond } from "../catalog/_http";

/** Cobros de un rango: `?from=AAAA-MM-DD&to=AAAA-MM-DD` (por defecto, hoy). */
export async function GET(req: Request) {
  const actor = await actorOr401(req);
  if (actor instanceof Response) return actor;
  const q = new URL(req.url).searchParams;
  return respond(await chargesList(actor, q.get("from") ?? undefined, q.get("to") ?? undefined));
}

/**
 * Registra un cobro o una seña:
 * `{ kind?: "cobro"|"seña", appointmentId?, patientId?, providerId?, method, note?, lines: [{ itemId?, name?, kind?, quantity?, amount? }], complete? }`.
 */
export async function POST(req: Request) {
  const actor = await actorOr401(req);
  if (actor instanceof Response) return actor;
  const b = await bodyOf<{
    kind: ChargeKind;
    appointmentId: string;
    patientId: string;
    providerId: string;
    method: ChargeMethod;
    note: string;
    lines: LineInput[];
    complete: boolean;
  }>(req);
  return respond(
    await createCharge(actor, {
      kind: b.kind,
      appointmentId: b.appointmentId,
      patientId: b.patientId,
      providerId: b.providerId,
      method: b.method as ChargeMethod,
      note: b.note,
      lines: b.lines ?? [],
      complete: b.complete === true,
    }),
  );
}
