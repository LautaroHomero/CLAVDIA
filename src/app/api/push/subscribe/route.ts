import { actorFromRequest } from "@/lib/auth/actor";
import { countPushSubscriptionsForUser, deletePushSubscription, savePushSubscription } from "@/lib/db/repo";
import { pushConfigured } from "@/lib/notify/push";

/** ¿Está configurado el push en el servidor y cuántos dispositivos tiene esta persona? */
export async function GET(req: Request) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  return Response.json({ configured: pushConfigured(), devices: await countPushSubscriptionsForUser(actor.userId) });
}

/** Registra este dispositivo (la `PushSubscription` del navegador) para recibir avisos. */
export async function POST(req: Request) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as {
    endpoint?: unknown;
    keys?: { p256dh?: unknown; auth?: unknown };
  };
  const { endpoint, keys } = body;
  if (typeof endpoint !== "string" || typeof keys?.p256dh !== "string" || typeof keys?.auth !== "string") {
    return Response.json({ error: "Suscripción inválida." }, { status: 400 });
  }
  await savePushSubscription(actor.userId, { endpoint, p256dh: keys.p256dh, auth: keys.auth }, req.headers.get("user-agent") ?? "");
  return Response.json({ ok: true });
}

export async function DELETE(req: Request) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  const { endpoint } = (await req.json().catch(() => ({}))) as { endpoint?: string };
  if (typeof endpoint === "string") await deletePushSubscription(endpoint, actor.userId);
  return Response.json({ ok: true });
}
