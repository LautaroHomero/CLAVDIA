// Fechas en castellano sin depender de Intl (Hermes lo trae recortado en algunos Android).
// `appointments.start` es hora local del consultorio: "YYYY-MM-DDThh:mm:ss", sin zona.

const DAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

export function parseLocal(iso: string): Date {
  const [d, t = "00:00"] = iso.split("T");
  const [y, m, day] = d.split("-").map(Number);
  const [h, mi] = t.split(":").map(Number);
  return new Date(y, m - 1, day, h || 0, mi || 0);
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const pad = (n: number) => String(n).padStart(2, "0");

export const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const hm = (iso: string) => iso.slice(11, 16);

/** "Martes 9 de diciembre" (con "Hoy" / "Mañana" cuando corresponde). */
export function dayLong(iso: string): string {
  const d = parseLocal(iso);
  const today = new Date();
  const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  if (ymd(d) === ymd(today)) return "Hoy";
  if (ymd(d) === ymd(tomorrow)) return "Mañana";
  return `${cap(DAYS[d.getDay()])} ${d.getDate()} de ${MONTHS[d.getMonth()]}`;
}

/** "mar 9 dic" */
export function dayShort(iso: string): string {
  const d = parseLocal(iso);
  return `${DAYS[d.getDay()].slice(0, 3)} ${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)}`;
}

/** "9 dic 2026" */
export function dateShort(iso: string): string {
  const d = parseLocal(iso.length === 10 ? `${iso}T12:00` : iso.slice(0, 16));
  return `${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)} ${d.getFullYear()}`;
}

export const money = (n: number) => `$${Math.round(n).toLocaleString("es-AR").replace(/,/g, ".")}`;

export function firstName(name: string): string {
  const parts = name.trim().split(/\s+/);
  // "Dr. Nicolás Ferrari" → "Nicolás"
  return (/^(dr|dra|lic)\.?$/i.test(parts[0]) ? parts[1] : parts[0]) ?? name;
}

export const STATUS_LABEL: Record<string, string> = {
  scheduled: "Programado",
  "in-progress": "En atención",
  completed: "Atendido",
  cancelled: "Cancelado",
  "no-show": "Ausente",
  left: "Se retiró",
};
