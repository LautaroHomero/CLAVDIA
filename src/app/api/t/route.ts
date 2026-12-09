import { verifyLink } from "@/lib/auth/action-link";
import { cancelFromLink, claimOffer, confirmFromLink, intakeFromLink } from "@/lib/domain/patient-journey";

/**
 * Acciones de un link de un toque (sin login): el token firmado dice sobre qué turno u oferta.
 * POST { token, action: "confirm" | "cancel" | "intake" | "claim", intake? }
 */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { token?: unknown; action?: unknown; intake?: unknown };
  const p = typeof body.token === "string" ? verifyLink(body.token) : null;
  if (!p) return Response.json({ error: "El link venció o no es válido." }, { status: 401 });

  if (p.k === "turno") {
    if (body.action === "confirm") return reply(await confirmFromLink(p.a));
    if (body.action === "cancel") return reply(await cancelFromLink(p.a));
    if (body.action === "intake") return reply(await intakeFromLink(p.a, body.intake));
  }
  if (p.k === "oferta" && body.action === "claim") return reply(await claimOffer(p.w, p.s));
  return Response.json({ error: "Acción no válida." }, { status: 400 });
}

const reply = (r: { ok: true; message: string } | { ok: false; error: string }) =>
  r.ok ? Response.json({ message: r.message }) : Response.json({ error: r.error }, { status: 409 });
