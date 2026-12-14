// Avisos de turno, por dos vías que se complementan:
// - Push remoto (servidor → Expo → FCM/APNs): confirmación, cancelación y recordatorio de 24 h,
//   los mismos eventos que ya disparaba `appointment-notifications.ts` para la PWA.
// - Recordatorio local 2 h antes, programado en el teléfono: llega aunque no haya señal y
//   no le cuesta nada al servidor. Se reprograma cada vez que se cargan los turnos.

import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { api } from "./api";
import { hm, parseLocal } from "./format";

const CHANNEL = "turnos";
const TOKEN_KEY = "klavdia.pushToken";
const LOCAL_LEAD_MIN = 120;

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

async function ensureChannel() {
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync(CHANNEL, {
    name: "Turnos",
    importance: Notifications.AndroidImportance.HIGH,
  });
}

export type PushState = "on" | "denied" | "off" | "unsupported";

export async function pushState(): Promise<PushState> {
  if (!Device.isDevice) return "unsupported";
  const { status } = await Notifications.getPermissionsAsync();
  return status === "granted" ? "on" : status === "denied" ? "denied" : "off";
}

/**
 * Pide permiso (si `ask`) y registra este teléfono en el servidor.
 * Devuelve el estado resultante; nunca lanza.
 */
export async function registerForPush(ask: boolean): Promise<PushState> {
  try {
    if (!Device.isDevice) return "unsupported";
    await ensureChannel(); // en Android 13+ el pedido de permiso no aparece sin canal
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== "granted" && ask) status = (await Notifications.requestPermissionsAsync()).status;
    if (status !== "granted") return status === "denied" ? "denied" : "off";
  } catch {
    return "off";
  }
  try {
    const projectId =
      Constants.easConfig?.projectId ??
      (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId;
    const { data: token } = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    await api("/api/push/mobile", { method: "POST", body: { token, platform: Platform.OS } });
    await SecureStore.setItemAsync(TOKEN_KEY, token);
  } catch {
    // Sin red o sin projectId (dev): el permiso está, los recordatorios locales funcionan
    // y el token se vuelve a registrar la próxima vez que se abra la app.
  }
  return "on";
}

/** Al cerrar sesión: el servidor deja de mandarle avisos a este teléfono. */
export async function unregisterPush(): Promise<void> {
  try {
    const token = await SecureStore.getItemAsync(TOKEN_KEY);
    if (token) await api("/api/push/mobile", { method: "DELETE", body: { token } });
    await SecureStore.deleteItemAsync(TOKEN_KEY);
    await Notifications.cancelAllScheduledNotificationsAsync();
  } catch {
    // best-effort
  }
}

/** Trae los turnos y reprograma los recordatorios (al abrir la app y después de reservar/cancelar). */
export async function syncReminders(): Promise<void> {
  try {
    const cal = await api<{ days: { items: { id: string; start: string; who: string; status: string }[] }[] }>(
      "/api/calendar",
    );
    await scheduleLocalReminders(cal.days.flatMap((d) => d.items));
  } catch {
    // best-effort
  }
}

/** Reprograma los recordatorios locales con los turnos vigentes. */
export async function scheduleLocalReminders(
  appts: { id: string; start: string; who: string; status: string }[],
): Promise<void> {
  try {
    if ((await pushState()) !== "on") return;
    await ensureChannel();
    // Solo los avisos de turnos: los de medicación (med-*) se manejan en med-reminders.ts.
    const prev = await Notifications.getAllScheduledNotificationsAsync();
    await Promise.all(
      prev.filter((n) => n.identifier.startsWith("turno-")).map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)),
    );
    const now = Date.now();
    // iOS guarda hasta 64 notificaciones locales; con los próximos 20 turnos sobra.
    const upcoming = appts.filter((a) => a.status === "scheduled").slice(0, 20);
    for (const a of upcoming) {
      const at = parseLocal(a.start).getTime() - LOCAL_LEAD_MIN * 60_000;
      if (at <= now) continue;
      await Notifications.scheduleNotificationAsync({
        identifier: `turno-${a.id}`,
        content: {
          title: "Tu turno es en 2 horas",
          body: `${hm(a.start)} h · ${a.who}`,
          data: { url: "/" },
        },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at, channelId: CHANNEL },
      });
    }
  } catch {
    // best-effort
  }
}
