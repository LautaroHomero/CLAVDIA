import { audit } from "@/lib/audit";
import { actorFromRequest } from "@/lib/auth/actor";
import { deleteAssessment, getCaseOwner, upsertAssessment } from "@/lib/db/progress-repo";
import { realNowIso } from "@/lib/domain/clock";
import { parseAssessment } from "@/lib/domain/measure";
import { canManagePhoto } from "@/lib/domain/progress";

type Ctx = { params: Promise<{ id: string }> };

/** Solo el profesional del seguimiento; el paciente nunca ve esto y el agente de IA no lo propone. */
async function authorize(req: Request, ctx: Ctx) {
  const actor = await actorFromRequest(req);
  if (!actor) return { error: Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 }) };
  const { id } = await ctx.params;
  const owner = await getCaseOwner(id);
  if (!owner || !canManagePhoto(actor, owner)) return { error: Response.json({ error: "Seguimiento no encontrado." }, { status: 404 }) };
  return { actor, id, owner };
}

/** Body: { value: "peor" | "igual" | "mejor", on?: YYYY-MM-DD, note? }. Una por fecha: pisa la del mismo día. */
export async function POST(req: Request, ctx: Ctx) {
  const a = await authorize(req, ctx);
  if (a.error) return a.error;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return Response.json({ error: "Pedido inválido." }, { status: 400 });
  const now = realNowIso();
  const p = parseAssessment(body, now.slice(0, 10));
  if (!p.ok) return Response.json({ error: p.error }, { status: p.status });
  const assessment = await upsertAssessment({ organizationId: a.owner.organizationId, caseId: a.id, ...p.value, createdBy: a.actor.userId, createdAt: now });
  await audit({ action: "patient.update", actor: a.actor, resourceType: "progress", resourceId: a.id, patientId: a.owner.patientId, detail: "evaluación del seguimiento", req });
  return Response.json({ ok: true, assessment });
}

/** ?on=YYYY-MM-DD */
export async function DELETE(req: Request, ctx: Ctx) {
  const a = await authorize(req, ctx);
  if (a.error) return a.error;
  const on = new URL(req.url).searchParams.get("on") ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(on)) return Response.json({ error: "Fecha inválida." }, { status: 400 });
  await deleteAssessment(a.id, on);
  await audit({ action: "patient.update", actor: a.actor, resourceType: "progress", resourceId: a.id, patientId: a.owner.patientId, detail: "evaluación borrada", req });
  return Response.json({ ok: true });
}
