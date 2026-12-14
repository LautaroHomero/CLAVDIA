// Recordatorios de medicación del paciente. Viven en el teléfono (no pasan por el servidor):
// llegan sin señal y no exponen qué toma la persona. Se reprograman al abrir la app.

import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { type MedPlan, lastDay, nextOccurrences } from "./med-plan";
import { registerForPush } from "./notifications";

export interface MedReminder {
  /** Id de la indicación (receta) a la que pertenece. */
  id: string;
  name: string;
  plan: MedPlan;
}

const KEY = "klavdia.medReminders";
const PREFIX = "med-";
const CHANNEL = "medicacion";
// iOS guarda hasta 64 notificaciones locales; 20 son de turnos, el resto para medicación.
const MAX_SCHEDULED = 40;

export async function loadMedReminders(): Promise<MedReminder[]> {
  try {
    const raw = await SecureStore.getItemAsync(KEY);
    const list = raw ? (JSON.parse(raw) as MedReminder[]) : [];
    const today = new Date();
    const ymd = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    return list.filter((r) => lastDay(r.plan) >= ymd); // los tratamientos terminados se descartan solos
  } catch {
    return [];
  }
}

async function ensureChannel() {
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync(CHANNEL, {
    name: "Medicación",
    importance: Notifications.AndroidImportance.HIGH,
  });
}

/** Reprograma los avisos de medicación (solo los propios: no toca los de turnos). */
export async function scheduleMedReminders(list?: MedReminder[]): Promise<void> {
  try {
    const reminders = list ?? (await loadMedReminders());
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    await Promise.all(
      scheduled.filter((n) => n.identifier.startsWith(PREFIX)).map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)),
    );
    if (!reminders.length) return;
    const { status } = await Notifications.getPermissionsAsync();
    if (status !== "granted") return;
    await ensureChannel();
    const now = new Date();
    const all = reminders
      .flatMap((r) => nextOccurrences(r.plan, now, MAX_SCHEDULED).map((o) => ({ r, ...o })))
      .sort((a, b) => a.at.getTime() - b.at.getTime())
      .slice(0, MAX_SCHEDULED);
    for (const o of all) {
      await Notifications.scheduleNotificationAsync({
        identifier: `${PREFIX}${o.r.id}-${o.index}`,
        content: { title: "Hora de tu medicación", body: o.r.name, data: { url: "/" } },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: o.at, channelId: CHANNEL },
      });
    }
  } catch {
    // best-effort
  }
}

/** Guarda (o reemplaza) el recordatorio de una receta. Pide permiso de notificaciones si hace falta. */
export async function saveMedReminder(r: MedReminder): Promise<{ ok: true } | { ok: false; error: string }> {
  const state = await registerForPush(true);
  if (state === "denied" || state === "off") {
    return { ok: false, error: "Para recordarte hay que permitir las notificaciones de Klavdia en los ajustes del teléfono." };
  }
  const list = [...(await loadMedReminders()).filter((x) => x.id !== r.id), r];
  await SecureStore.setItemAsync(KEY, JSON.stringify(list));
  await scheduleMedReminders(list);
  return { ok: true };
}

export async function removeMedReminder(id: string): Promise<void> {
  const list = (await loadMedReminders()).filter((x) => x.id !== id);
  await SecureStore.setItemAsync(KEY, JSON.stringify(list));
  await scheduleMedReminders(list);
}

/** Al cerrar sesión: no quedan avisos de medicación de la persona anterior. */
export async function clearMedReminders(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(KEY);
  } catch {
    // best-effort
  }
}
