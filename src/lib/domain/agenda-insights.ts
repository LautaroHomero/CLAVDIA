/*
 * Agenda inteligente sin IA: reglas simples sobre lo que ya se mide.
 *   - Duración real: si un profesional tarda sistemáticamente distinto de lo que agenda, sugerir.
 *   - Riesgo de ausencia: quien faltó varias veces recibe un aviso extra el mismo día.
 * Funciones puras (testeadas en tests/agenda-insights.test.ts).
 */

/** Con menos consultas medidas que esto, no sugerimos nada (el promedio no dice mucho). */
export const MIN_MEASURED = 10;

/**
 * Duración de turno sugerida (múltiplo de 5) cuando la mediana real se aleja 5 min o más de lo
 * que se agenda. null = está bien como está o no hay datos suficientes.
 */
export function suggestedMinutes(s: { count: number; medianMinutes: number; scheduledMinutes: number }): number | null {
  if (s.count < MIN_MEASURED) return null;
  if (Math.abs(s.medianMinutes - s.scheduledMinutes) < 5) return null;
  const v = Math.ceil(s.medianMinutes / 5) * 5;
  return Math.min(120, Math.max(10, v));
}

/**
 * ¿Suele faltar? Dos ausencias o más y al menos 1 de cada 4 turnos cerrados en el último año,
 * en ESTE consultorio (no se cruza el comportamiento entre consultorios).
 */
export function atNoShowRisk(s: { noShows: number; closed: number }): boolean {
  return s.noShows >= 2 && s.closed > 0 && s.noShows / s.closed >= 0.25;
}
