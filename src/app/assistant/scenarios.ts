/** Atajos de la barra de Klavdia: pedidos típicos de pacientes (recepción) o consultas del profesional. */
export type Scenario = { label: string; text: string };

export const SCENARIOS: Record<"medico" | "recepcion", Scenario[]> = {
  recepcion: [
    {
      label: "Renovar receta",
      text: "Llamó Jorge Fernández (DNI 20.999.888), quiere renovar la receta de Apixabán.",
    },
    {
      label: "Cancelar turno (homónimo)",
      text: "Una paciente de apellido Gómez quiere cancelar el turno que tiene mañana.",
    },
    {
      label: "Reembolso alto",
      text: "Lucía Ortiz (DNI 39.222.777) reclama que le devuelvan los $180.000 de la resonancia.",
    },
    {
      label: "Alta de paciente",
      text: "Dá de alta a Carla Ruiz, DNI 45.888.111, nació el 1999-09-20, cobertura Swiss Medical SMG40.",
    },
  ],
  medico: [
    { label: "Turnos de mañana", text: "¿Qué turnos tengo mañana?" },
    { label: "Ficha de paciente", text: "Traeme la ficha de Jorge Fernández." },
    { label: "Pendientes", text: "¿Qué tengo pendiente de aprobar?" },
    { label: "Renovar receta", text: "Renová la receta de Apixabán 5 mg de Jorge Fernández." },
  ],
};
