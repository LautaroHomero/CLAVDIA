import type { ExpenseCategory } from "@/lib/db/expenses-repo";

/** Categorías de gasto (también las usa la pantalla de Caja: sin imports de servidor). */
export const EXPENSE_CATEGORIES: { id: ExpenseCategory; label: string }[] = [
  { id: "alquiler", label: "Alquiler y expensas" },
  { id: "sueldos", label: "Sueldos y cargas" },
  { id: "honorarios", label: "Honorarios" },
  { id: "insumos", label: "Insumos" },
  { id: "servicios", label: "Servicios (luz, internet, limpieza)" },
  { id: "impuestos", label: "Impuestos y tasas" },
  { id: "mantenimiento", label: "Mantenimiento" },
  { id: "equipamiento", label: "Equipamiento" },
  { id: "publicidad", label: "Publicidad" },
  { id: "otros", label: "Otros" },
];
