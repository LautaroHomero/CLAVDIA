// Recordatorios de medicación: lógica pura (sin React Native) para poder testearla.
// El profesional escribe la posología en texto libre ("cada 8 horas por 7 días"); acá se
// sugiere un plan de recordatorios a partir de ese texto y el paciente lo ajusta.

export interface MedPlan {
  /** Horas del día, "HH:MM", ordenadas. */
  times: string[];
  /** Cantidad de días de tratamiento, contando desde `startDate`. */
  days: number;
  /** "YYYY-MM-DD" (día local). */
  startDate: string;
}

export const MAX_DAYS = 60;
const pad = (n: number) => String(n).padStart(2, "0");
const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

/** Horas "HH:MM" repartidas cada `everyHours` horas desde `firstHour` (0-23). */
export function timesEvery(everyHours: number, firstHour: number): string[] {
  const step = Math.min(24, Math.max(1, Math.round(everyHours)));
  const out = new Set<string>();
  for (let h = firstHour; h < firstHour + 24; h += step) out.add(`${pad(((h % 24) + 24) % 24)}:00`);
  return [...out].sort();
}

/** Lee frecuencia y duración del texto de la receta. `days` null = no se pudo leer. */
export function suggestPlan(text: string): { everyHours: number; days: number | null } {
  const t = norm(text);
  let everyHours = 24;
  const cada = /cada\s+(\d{1,2})\s*(?:h\b|hs\b|hora)/.exec(t);
  const veces = /(\d)\s*(?:veces|vez)\s*(?:al|por|x)\s*dia/.exec(t);
  if (cada) everyHours = Number(cada[1]);
  else if (veces) everyHours = 24 / Math.max(1, Number(veces[1]));
  else if (/(?:una|1)\s*vez\s*(?:al|por)\s*dia|diari|por la (?:noche|manana)/.test(t)) everyHours = 24;
  else if (/mañana y noche|manana y noche|desayuno y cena/.test(t)) everyHours = 12;

  let days: number | null = null;
  const dur = /(?:por|durante|x)\s+(\d{1,3})\s*(dias?|semanas?|meses|mes)\b/.exec(t);
  if (dur) {
    const n = Number(dur[1]);
    days = dur[2].startsWith("sem") ? n * 7 : dur[2].startsWith("mes") ? n * 30 : n;
  }
  return { everyHours: Math.min(24, Math.max(1, everyHours)), days: days && days > 0 ? Math.min(days, MAX_DAYS) : null };
}

/** Un instante concreto de aviso. */
export interface Occurrence {
  at: Date;
  index: number;
}

/** Próximos avisos de un plan a partir de `now`, hasta `limit`. Hora local del teléfono. */
export function nextOccurrences(plan: MedPlan, now: Date, limit: number): Occurrence[] {
  const [y, m, d] = plan.startDate.split("-").map(Number);
  const out: Occurrence[] = [];
  for (let day = 0; day < plan.days && out.length < limit; day++) {
    for (const time of plan.times) {
      const [h, mi] = time.split(":").map(Number);
      const at = new Date(y, m - 1, d + day, h, mi);
      if (at.getTime() > now.getTime()) out.push({ at, index: day * plan.times.length + plan.times.indexOf(time) });
      if (out.length >= limit) break;
    }
  }
  return out;
}

/** Último día cubierto por el plan ("YYYY-MM-DD"). */
export function lastDay(plan: MedPlan): string {
  const [y, m, d] = plan.startDate.split("-").map(Number);
  const e = new Date(y, m - 1, d + plan.days - 1);
  return `${e.getFullYear()}-${pad(e.getMonth() + 1)}-${pad(e.getDate())}`;
}

/** Nombre corto del medicamento a partir del título "Receta · Amoxicilina 500 mg · 21 comp". */
export function medName(title: string): string {
  return title.replace(/^Receta\s*·\s*/i, "").split("·")[0].trim() || "tu medicación";
}
