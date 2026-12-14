import { audit } from "@/lib/audit";
import { actorFromRequest } from "@/lib/auth/actor";
import { ownConsultation, signConsultation } from "@/lib/domain/consultation";
import type { ClinicalNote } from "@/lib/db/repo";

/** Firma del profesional: guarda la nota y ejecuta solo las acciones elegidas. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  const own = await ownConsultation(actor, (await ctx.params).id);
  if (!own.ok) return Response.json({ error: own.error }, { status: own.status });

  const body = (await req.json().catch(() => ({}))) as { note?: Partial<ClinicalNote>; selected?: unknown; acknowledged?: unknown };
  const base = own.c.note;
  if (!base) return Response.json({ error: "Primero hay que redactar la nota." }, { status: 409 });
  const str = (v: unknown, fallback: string) => (typeof v === "string" ? v.slice(0, 4000) : fallback);
  const opt = (v: unknown, fallback: string | undefined) => (typeof v === "string" ? v.slice(0, 4000) : fallback);
  const note: ClinicalNote = {
    motivo: str(body.note?.motivo, base.motivo),
    subjetivo: str(body.note?.subjetivo, base.subjetivo),
    antecedentes: opt(body.note?.antecedentes, base.antecedentes),
    examen: str(body.note?.examen, base.examen),
    diagnostico: opt(body.note?.diagnostico, base.diagnostico),
    plan: str(body.note?.plan, base.plan),
    considerar: base.considerar, // lo arma el sistema; no se edita
    sugerencias: base.sugerencias, // ídem: ideas de la IA, quedan registradas tal cual
  };
  const selected = Array.isArray(body.selected) ? body.selected.filter((s): s is string => typeof s === "string") : [];
  const acknowledged = Array.isArray(body.acknowledged)
    ? body.acknowledged.filter((s): s is string => typeof s === "string")
    : [];
  const r = await signConsultation(actor, own.c, { note, selected, acknowledged });
  if (!r.ok) {
    return Response.json(
      { error: r.error, rxAlerts: "rxAlerts" in r ? r.rxAlerts : undefined },
      { status: r.status },
    );
  }
  await audit({
    action: "consultation.sign",
    actor,
    resourceType: "consultation",
    resourceId: own.c.id,
    patientId: own.c.patientId,
    detail: acknowledged.length ? `alertas de receta reconocidas: ${acknowledged.join(", ")}` : undefined,
    req,
  });
  return Response.json({ done: r.done, failed: r.failed });
}
