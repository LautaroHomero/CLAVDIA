/** Atajos de la barra de Klavdia: lo que más se pide en el día. */
export type Scenario = { label: string; text: string };

export const SCENARIOS: Record<"medico" | "recepcion", Scenario[]> = {
  recepcion: [
    { label: "¿Quién sigue?", text: "¿Quién sigue?" },
    {
      label: "Cancelar los turnos de la tarde",
      // Es un atajo de un toque: pide ver la lista y aprobar antes de que se cancele nada.
      text: "Quiero cancelar los turnos de hoy a la tarde. Mostrame cuáles son y pedime aprobación antes de cancelar.",
    },
    { label: "¿Cuánto llevamos en caja?", text: "¿Cuánto llevamos en caja?" },
  ],
  medico: [
    { label: "¿Quién sigue?", text: "¿Quién sigue?" },
    { label: "Turnos de mañana", text: "¿Qué turnos tengo mañana?" },
    { label: "Pendientes", text: "¿Qué tengo pendiente de aprobar?" },
  ],
};
