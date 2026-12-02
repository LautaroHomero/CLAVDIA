/**
 * Reloj de la app. Los turnos se guardan como hora local "naive" del consultorio
 * (`YYYY-MM-DDThh:mm:ss`, sin zona). Por eso "ahora" y "hoy" se calculan SIEMPRE en
 * la zona del consultorio (`APP_TIMEZONE`, por defecto Buenos Aires), nunca con la
 * hora local del servidor: en Vercel el servidor corre en UTC y todo quedaría
 * corrido 3 h (horarios que no se ofrecen, turnos dados por ausentes antes de tiempo,
 * "hoy" que cambia a las 21 h).
 *
 * Todo se calcula en cada llamado: un proceso que cruza la medianoche no se queda
 * con el día anterior.
 */
export const APP_TIMEZONE = process.env.APP_TIMEZONE || "America/Argentina/Buenos_Aires";

const pad = (n: number) => String(n).padStart(2, "0");

const PARTS = new Intl.DateTimeFormat("en-CA", {
  timeZone: APP_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

/** Un instante real → hora local naive del consultorio, `YYYY-MM-DDThh:mm:ss`. */
export function localIsoOf(instant: Date | number | string): string {
  const d = instant instanceof Date ? instant : new Date(instant);
  const p = Object.fromEntries(PARTS.formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
}

/** La hora real del consultorio en este momento (segundos en 00). */
export function realNowIso(): string {
  return `${localIsoOf(new Date()).slice(0, 16)}:00`;
}

/** Shift a local `YYYY-MM-DDThh:mm:ss` string by N minutes, seconds zeroed (aritmética naive, sin zona). */
export function shiftIso(isoStr: string, minutes: number): string {
  const d = new Date(`${isoStr.slice(0, 16)}:00Z`);
  d.setUTCMinutes(d.getUTCMinutes() + minutes, 0, 0);
  return d.toISOString().slice(0, 19);
}

const addDaysYmd = (ymd: string, n: number) => shiftIso(`${ymd}T12:00:00`, n * 1440).slice(0, 10);

/** Hoy en el consultorio, `YYYY-MM-DD`. */
export function todayIso(): string {
  return realNowIso().slice(0, 10);
}
export function tomorrowIso(): string {
  return addDaysYmd(todayIso(), 1);
}
/** "MM-DD" de hoy (cumpleaños). */
export function todayMmdd(): string {
  return todayIso().slice(5);
}

const label = (ymd: string) =>
  new Date(`${ymd}T12:00:00Z`).toLocaleDateString("es-AR", {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
export const todayLabel = () => label(todayIso());
export const tomorrowLabel = () => label(tomorrowIso());

/** Minutos (naive, en hora del consultorio) desde ahora hasta `startIso`; negativo si ya pasó. */
export function minutesUntil(startIso: string): number {
  return (Date.parse(`${startIso.slice(0, 16)}:00Z`) - Date.parse(`${realNowIso()}Z`)) / 60000;
}

/** Ahora redondeado al :00 / :30 anterior — el reloj inicial de la agenda. */
export function demoHalfHourFloor(): string {
  const now = realNowIso();
  const m = Number(now.slice(14, 16));
  return `${now.slice(0, 14)}${m < 30 ? "00" : "30"}:00`;
}

/** Primer :00 / :30 estrictamente después de ahora + `bufferMin`. */
export function demoNextSlot(bufferMin = 10): string {
  const t = shiftIso(realNowIso(), bufferMin);
  const m = Number(t.slice(14, 16));
  return m < 30 ? `${t.slice(0, 14)}30:00` : shiftIso(`${t.slice(0, 14)}00:00`, 60);
}

/** Pasada esta hora de su inicio sin que nadie lo cierre, un turno "programado" se da por ausente. */
export const STALE_APPOINTMENT_MINUTES = 60;

/**
 * ¿El horario de un turno que sigue "programado" ya pasó hace más de `graceMin`
 * (hora REAL del consultorio)? Un turno así no se avisa ni se muestra como vigente.
 */
export function isStaleStart(startIso: string, graceMin = STALE_APPOINTMENT_MINUTES): boolean {
  return startIso < shiftIso(realNowIso(), -graceMin);
}
