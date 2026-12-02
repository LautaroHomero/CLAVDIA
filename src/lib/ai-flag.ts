/**
 * ¿Está prendido el asistente de IA (chat, agente, aprobaciones)?
 *
 * Apagado por defecto: el MVP saca turnos de forma mecánica (buscar, elegir horario, confirmar), sin
 * modelo de por medio. Se prende con `AI_ENABLED=on`. Se lee en el servidor y se le pasa a la UI como
 * prop, así que no hace falta `NEXT_PUBLIC_*` ni rebuild para cambiarlo.
 */
export function aiEnabled(): boolean {
  return process.env.AI_ENABLED === "on";
}
