import { actorFromRequest } from "@/lib/auth/actor";
import { deleteMobilePushToken, saveMobilePushToken } from "@/lib/db/mobile-repo";

const EXPO_TOKEN = /^Expo(nent)?PushToken\[[^\]]{10,200}\]$/;

/** Registra el token de push de esta instalación de la app nativa. */
export async function POST(req: Request) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  const { token, platform } = (await req.json().catch(() => ({}))) as { token?: unknown; platform?: unknown };
  if (typeof token !== "string" || !EXPO_TOKEN.test(token)) {
    return Response.json({ error: "Token inválido." }, { status: 400 });
  }
  await saveMobilePushToken(actor.userId, token, typeof platform === "string" ? platform : "");
  return Response.json({ ok: true });
}

/** Al cerrar sesión: este teléfono deja de recibir avisos de esta cuenta. */
export async function DELETE(req: Request) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  const { token } = (await req.json().catch(() => ({}))) as { token?: string };
  if (typeof token === "string") await deleteMobilePushToken(token, actor.userId);
  return Response.json({ ok: true });
}
