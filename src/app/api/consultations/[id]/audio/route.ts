import { audit } from "@/lib/audit";
import { actorFromRequest } from "@/lib/auth/actor";
import { appendConsultationTranscript, getPatient, type TranscriptSegment } from "@/lib/db/repo";
import { ownConsultation } from "@/lib/domain/consultation";
import { MAX_CHUNK_BYTES, sttConfigured, sttContext, transcribeChunk } from "@/lib/stt";

export const maxDuration = 60;

/**
 * Un tramo de audio de la consulta (≈1 min, cortado en un silencio) → texto con voces separadas.
 * El audio no se guarda: se transcribe y se descarta. El texto se agrega al borrador de la consulta.
 *
 * Body: el audio crudo (Content-Type audio/webm, audio/mp4, …).
 * Query: block (n° de tramo, para nombrar las voces) y elapsed (segundos de consulta hasta acá).
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  const own = await ownConsultation(actor, (await ctx.params).id);
  if (!own.ok) return Response.json({ error: own.error }, { status: own.status });
  if (own.c.status !== "draft" || own.c.note)
    return Response.json({ error: "La consulta ya tiene nota: no se puede seguir grabando." }, { status: 409 });
  if (!sttConfigured()) return Response.json({ error: "Transcripción en el servidor no configurada." }, { status: 501 });

  const mime = (req.headers.get("content-type") ?? "").split(";")[0].trim();
  if (!mime.startsWith("audio/")) return Response.json({ error: "Se esperaba audio." }, { status: 415 });
  const audio = await req.arrayBuffer();
  if (audio.byteLength === 0) return Response.json({ segments: [] });
  if (audio.byteLength > MAX_CHUNK_BYTES) return Response.json({ error: "Tramo de audio demasiado largo." }, { status: 413 });

  const url = new URL(req.url);
  const block = Math.max(0, Math.floor(Number(url.searchParams.get("block")) || 0));
  const elapsed = Math.max(0, Number(url.searchParams.get("elapsed")) || 0);

  let utterances;
  try {
    const patient = await getPatient(own.c.patientId);
    const context = sttContext({
      medications: patient?.medications.map((m) => m.name),
      allergies: patient?.allergies,
      previousText: own.c.transcript.map((s) => s.text).join(" "),
    });
    utterances = await transcribeChunk(audio, req.headers.get("content-type") ?? mime, context);
  } catch (err) {
    console.error("[consulta] stt error:", err);
    return Response.json({ error: "No se pudo transcribir este tramo." }, { status: 502 });
  }

  const segments: TranscriptSegment[] = utterances.map((u) => ({ speaker: "?", text: u.text, voice: `b${block}-${u.speaker}` }));
  await appendConsultationTranscript(own.c.id, segments, elapsed);
  await audit({
    action: "consultation.audio",
    actor,
    resourceType: "consultation",
    resourceId: own.c.id,
    patientId: own.c.patientId,
    detail: `tramo ${block}, ${segments.length} frases`,
    req,
  });
  return Response.json({ segments });
}
