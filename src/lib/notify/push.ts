import webpush from "web-push";
import { deletePushSubscription, listPushSubscriptionsForPatient } from "@/lib/db/repo";

/**
 * Web Push (PWA) a los dispositivos del paciente — gratis, sin cuenta de Apple.
 * En iPhone funciona (iOS 16.4+) cuando la web está agregada a la pantalla de
 * inicio. Requiere VAPID_PRIVATE_KEY + NEXT_PUBLIC_VAPID_PUBLIC_KEY (ver .env.example).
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

/**
 * Manda la notificación a todos los dispositivos del paciente. Devuelve cuántos
 * recibieron (0 = no tiene la web instalada / sin permiso → usar el canal de respaldo).
 * Nunca lanza: una falla de entrega no rompe el flujo que la disparó.
 */
export async function sendPushToPatient(patientId: string, payload: PushPayload): Promise<number> {
  if (!ensureVapid()) return 0;
  let delivered = 0;
  try {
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
  } catch (err) {
    console.error("[push] no se pudo notificar:", err);
  }
  return delivered;
}
