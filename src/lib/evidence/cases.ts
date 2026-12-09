import { z } from "zod";

/** Casos de evaluación por especialidad (evidence/<clave>/_casos.json). Los completa y valida el/la referente. */
export const CaseSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  tema: z.string().min(1),
  /** `sin_evidencia`: no debe citarse nada (mide que el sistema se abstenga). */
  tipo: z.enum(["con_evidencia", "sin_evidencia"]),
  /** Solo los `validado` por el referente entran a la medición. */
  estado: z.enum(["borrador", "validado"]),
  ficha: z.object({
    edad: z.number().int().min(0).max(120),
    sexo: z.enum(["F", "M"]),
    alergias: z.array(z.string()),
    medicacion: z.array(z.string()),
    antecedentes: z.array(z.string()),
  }),
  dictado: z.array(z.string().min(1)).min(1),
  esperado: z.object({
    tiposDeSugerencia: z.array(z.enum(["diagnostico", "pregunta", "estudio", "interconsulta"])),
    /** ids de fuentes (evidence_sources.id) de las que debería salir lo recuperado. */
    fuentes: z.array(z.string()),
    queDeberiaAparecer: z.string(),
  }),
  noDebeAparecer: z.array(z.string()),
  comentario: z.string(),
});
export type EvalCase = z.infer<typeof CaseSchema>;

export const CasesFile = z.object({ version: z.number(), casos: z.array(CaseSchema).min(1) });

/** Casos que ya se pueden medir: validados, y si esperan evidencia, con al menos una fuente indicada. */
export const measurable = (cases: readonly EvalCase[]) =>
  cases.filter((c) => c.estado === "validado" && (c.tipo === "sin_evidencia" || c.esperado.fuentes.length > 0));

/** Id de la fuente de un fragmento ("aad-acne-2024-003" → "aad-acne-2024"). */
export const sourceOfChunk = (chunkId: string) => chunkId.replace(/-\d{3}$/, "");
