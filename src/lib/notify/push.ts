import webpush from "web-push";
import { deletePushSubscription, listPushSubscriptionsForPatient } from "@/lib/db/repo";
import { deleteMobilePushToken, listMobilePushTokensForPatient } from "@/lib/db/mobile-repo";

/**
 * Push a los dispositivos del paciente, por dos vías:
 * - Web Push (PWA): gratis, sin cuenta de Apple. En iPhone funciona (iOS 16.4+)
 *   cuando la web está agregada a la pantalla de inicio. Requiere VAPID_PRIVATE_KEY +
 *   NEXT_PUBLIC_VAPID_PUBLIC_KEY (ver .env.example).
 * - App nativa (Expo → FCM/APNs): sin credenciales propias; `EXPO_ACCESS_TOKEN` es
 *   opcional (solo si se activa "enhanced push security" en el proyecto de Expo).
 */
export interface PushPayload {
  title: string;
  body: string;
  /** Ruta a abrir al tocar la notificación. */
  url?: string;
  /** Misma `tag` reemplaza la notificación anterior en vez de apilar otra. */
  tag?: string;
}

export function pushConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
}

let vapidSet = false;
function ensureVapid(): boolean {
  if (!pushConfigured()) return false;
  if (!vapidSet) {
    webpush.setVapidDetails(
      process.env.VAPID_SUBJECT?.trim() || "mailto:soporte@klavdia.app",
      process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!,
      process.env.VAPID_PRIVATE_KEY!,
    );
    vapidSet = true;
  }
  return true;
}

async function sendWebPush(patientId: string, payload: PushPayload): Promise<number> {
  if (!ensureVapid()) return 0;
  let delivered = 0;
  const subs = await listPushSubscriptionsForPatient(patientId);
  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify(payload),
          { TTL: 60 * 60 * 12 },
        );
        delivered++;
      } catch (err) {
        const code = (err as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await deletePushSubscription(s.endpoint); // suscripción vencida
        else console.error("[push] error enviando:", code ?? err);
      }
    }),
  );
  return delivered;
}

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";

/** Envía por el servicio de push de Expo. Los tickets con DeviceNotRegistered borran el token. */
async function sendMobilePush(patientId: string, payload: PushPayload): Promise<number> {
  const tokens = await listMobilePushTokensForPatient(patientId);
  if (tokens.length === 0) return 0;
  const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json" };
  if (process.env.EXPO_ACCESS_TOKEN) headers.authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
  const messages = tokens.map((to) => ({
    to,
    title: payload.title,
    body: payload.body,
    sound: "default",
    channelId: "turnos",
    ttl: 60 * 60 * 12,
    data: { url: payload.url ?? "/", tag: payload.tag ?? "" },
  }));
  const res = await fetch(EXPO_PUSH_URL, { method: "POST", headers, body: JSON.stringify(messages) });
  if (!res.ok) {
    console.error("[push] Expo respondió", res.status);
    return 0;
  }
  const { data } = (await res.json()) as {
    data?: { status: "ok" | "error"; details?: { error?: string } }[];
  };
  let delivered = 0;
  await Promise.all(
    (data ?? []).map(async (ticket, i) => {
      if (ticket.status === "ok") delivered++;
      else if (ticket.details?.error === "DeviceNotRegistered") await deleteMobilePushToken(tokens[i]);
      else console.error("[push] ticket Expo con error:", ticket.details?.error);
    }),
  );
  return delivered;
}

/**
 * Manda la notificación a todos los dispositivos del paciente (PWA + app nativa).
 * Devuelve cuántos recibieron (0 = sin app instalada / sin permiso → usar el canal de respaldo).
 * Nunca lanza: una falla de entrega no rompe el flujo que la disparó.
 */
export async function sendPushToPatient(patientId: string, payload: PushPayload): Promise<number> {
  const results = await Promise.allSettled([sendWebPush(patientId, payload), sendMobilePush(patientId, payload)]);
  let delivered = 0;
  for (const r of results) {
    if (r.status === "fulfilled") delivered += r.value;
    else console.error("[push] no se pudo notificar:", r.reason);
  }
  return delivered;
}
