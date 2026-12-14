/**
 * Textos de error que ve la persona. Reglas: nunca un id interno, nunca un estado en
 * inglés, y siempre qué hacer a continuación. Puro (sin base ni reloj implícito) para
 * poder usarlo en el servidor, la web y los tests.
 */
import type { AppointmentStatus } from "./types";

const DAYS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];

/** "hoy a las 15:00", "mañana a las 9:30" o "lun 14/12 a las 15:00". */
export function whenLabel(startIso: string, todayYmd: string): string {
  const ymd = startIso.slice(0, 10);
  const hm = startIso.slice(11, 16).replace(/^0(\d)/, "$1");
  if (ymd === todayYmd) return `hoy a las ${hm}`;
  const tomorrow = new Date(`${todayYmd}T12:00:00Z`);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  if (ymd === tomorrow.toISOString().slice(0, 10)) return `mañana a las ${hm}`;
  const d = new Date(`${ymd}T12:00:00Z`);
  return `${DAYS[d.getUTCDay()]} ${ymd.slice(8, 10)}/${ymd.slice(5, 7)} a las ${hm}`;
}

/** Estado de un turno, dicho como lo diría recepción ("ya fue …"). */
const STATUS_PHRASE: Record<string, string> = {
  scheduled: "está programado",
  waiting: "está en sala de espera",
  "in-progress": "está en consulta",
  cancelled: "fue cancelado",
  completed: "ya fue atendido",
  "no-show": "quedó como ausente",
  left: "quedó como que se fue sin atenderse",
};

export function statusPhrase(status: AppointmentStatus | string): string {
  return STATUS_PHRASE[status] ?? "ya no está pendiente";
}

/** Nombre corto de cada paso del flujo del día. */
const FLOW_LABEL: Record<string, string> = {
  scheduled: "programado",
  waiting: "en sala de espera",
  "in-progress": "en consulta",
  completed: "atendido",
  left: "se fue",
  "no-show": "ausente",
  cancelled: "cancelado",
};

export function flowLabel(state: string): string {
  return FLOW_LABEL[state] ?? state;
}

export const msg = {
  slotMissing: "Ese horario ya no está en la agenda. Elegí otro.",
  slotTaken: (when?: string) =>
    when ? `El horario de ${when} ya lo tomó otra persona. Elegí otro.` : "Ese horario ya lo tomó otra persona. Elegí otro.",
  slotPast: (when?: string) =>
    when ? `El horario de ${when} ya pasó. Elegí uno más adelante.` : "Ese horario ya pasó. Elegí uno más adelante.",
  slotUnavailable: "Ese horario ya no está disponible. Elegí otro.",
  appointmentMissing: "No encontramos ese turno. Puede que lo hayan borrado o cambiado; actualizá la pantalla.",
  appointmentNotPending: (status: string) =>
    `No se puede: ese turno ${statusPhrase(status)}. Actualizá la pantalla para ver cómo quedó.`,
  flowNotAllowed: (from: string, to: string) =>
    `Un turno ${flowLabel(from)} no puede pasar a «${flowLabel(to)}». Actualizá la pantalla para ver cómo quedó.`,
  patientMissing: "No encontramos a ese paciente. Buscalo de nuevo por nombre o DNI.",
  invoiceMissing: "No encontramos esa factura. Actualizá la pantalla.",
  signedOut: "Tu sesión se cerró. Volvé a entrar.",
  noOrg: "Elegí un consultorio para seguir.",
  badDate: "La fecha no es válida.",
  notFound: "No lo encontramos. Puede que ya no exista; actualizá la pantalla.",
  forbidden: "No tenés permiso para hacer esto.",
};

/**
 * Texto para mostrar de un error atrapado en la pantalla. Las fallas de red o de una
 * respuesta que no es JSON (servidor caído, tiempo agotado) traen textos del navegador
 * en inglés ("Failed to fetch", "Unexpected token '<'"): esos se traducen.
 */
export function errorText(e: unknown, fallback = "Algo salió mal. Probá de nuevo."): string {
  const m = e instanceof Error ? e.message : typeof e === "string" ? e : "";
  if (!m) return fallback;
  if (e instanceof SyntaxError || /unexpected token|json|is not valid/i.test(m)) {
    return "El servidor no respondió bien. Esperá unos segundos y probá de nuevo.";
  }
  if (/failed to fetch|networkerror|load failed|network request failed|aborted|timeout/i.test(m)) {
    return "No pudimos conectar. Revisá tu conexión y probá de nuevo.";
  }
  return m;
}
