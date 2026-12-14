import { audit } from "@/lib/audit";
import { actorFromRequest } from "@/lib/auth/actor";
import { draftNote, ownConsultation, type ScribeSegment } from "@/lib/domain/consultation";

export const maxDuration = 120;

/** Transcripción → nota clínica + acciones propuestas (no ejecuta nada). */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  const own = await ownConsultation(actor, (await ctx.params).id);
  if (!own.ok) return Response.json({ error: own.error }, { status: own.status });

  await audit({ action: "consultation.note", actor, resourceType: "consultation", resourceId: own.c.id, patientId: own.c.patientId, req });
  const body = (await req.json().catch(() => ({}))) as { segments?: unknown; durationSeconds?: unknown };
  const segments: ScribeSegment[] = [];
  if (Array.isArray(body.segments)) {
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
    for (const s of body.segments) {
      // Acepta texto suelto o { text, gapMs, pitchHz, voice } (pausa previa, tono medio y voz de la diarización).
      if (typeof s === "string") segments.push({ text: s });
      else if (s && typeof s === "object" && typeof (s as { text?: unknown }).text === "string") {
        const o = s as { text: string; gapMs?: unknown; pitchHz?: unknown; voice?: unknown };
        const voice = typeof o.voice === "string" && /^b\d{1,4}-\d{1,2}$/.test(o.voice) ? o.voice : undefined;
        segments.push({ text: o.text, gapMs: num(o.gapMs), pitchHz: num(o.pitchHz), voice });
      }
    }
  }
  const r = await draftNote(own.c, segments, Number(body.durationSeconds) || 0);
  if (!r.ok) return Response.json({ error: r.error }, { status: r.status });
  return Response.json({ transcript: r.transcript, note: r.note, proposals: r.proposals, notice: r.notice });
}
