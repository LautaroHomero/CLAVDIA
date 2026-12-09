import { readFileSync } from "node:fs";
import { join } from "node:path";
import { norm } from "@/lib/domain/rx-safety";
import { buildTsQuery } from "./query";
import { countChunks, searchChunks } from "./repo";
import type { EvidenceChunk, EvidenceCitation } from "./types";

export type { EvidenceChunk, EvidenceCitation } from "./types";

/*
 * Evidencia médica para las sugerencias del/la profesional (NO para el paciente ni para el chat del agente).
 * El modelo no "recuerda" guías: recibe fragmentos recuperados de una base curada y solo puede citar esos.
 * Cada especialidad se activa con un pack en `src/lib/agent/especialidades/<clave>.md`; sin pack, nada cambia.
 * `EVIDENCE=off` lo apaga.
 */

const TOP_K = Number(process.env.EVIDENCE_TOP_K ?? 6);
/** Umbral de `ts_rank_cd`. Se calibra con el set de casos de cada especialidad, por eso es configurable. */
const MIN_RANK = Number(process.env.EVIDENCE_MIN_RANK ?? 0);

/** "Dermatología" → "dermatologia". */
export const specialtyKey = (specialty: string) =>
  norm(specialty)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** Especialidades con pack. Agregar un área = su `.md` + sumarla acá + cargar fuentes + sus fuentes en evidence/<clave>/. */
const PACKS = new Set(["dermatologia"]);

export const evidenceEnabled = () => process.env.EVIDENCE !== "off";

/** Criterio de la especialidad (Markdown), o `null` si esa especialidad no tiene pack. */
export function loadSpecialtyPack(specialty: string): string | null {
  const key = specialtyKey(specialty);
  if (!PACKS.has(key)) return null;
  return readFileSync(join(process.cwd(), `src/lib/agent/especialidades/${key}.md`), "utf8");
}

/**
 * Fragmentos de evidencia para esta consulta. Nunca rompe la redacción de la nota: ante cualquier error
 * o si la especialidad no tiene pack ni fuentes cargadas, devuelve `[]` y la nota sale como siempre.
 */
export async function retrieveEvidence(specialty: string, ...contextTexts: string[]): Promise<EvidenceChunk[]> {
  if (!evidenceEnabled()) return [];
  const key = specialtyKey(specialty);
  if (!PACKS.has(key)) return [];
  try {
    if ((await countChunks(key)) === 0) return [];
    const q = buildTsQuery(...contextTexts);
    if (!q) return [];
    return await searchChunks(key, q, TOP_K, MIN_RANK);
  } catch (err) {
    console.error("[evidencia] no se pudo buscar evidencia:", err instanceof Error ? err.message : err);
    return [];
  }
}

/** Bloque del prompt con los fragmentos, cada uno con su id (el único que el modelo puede citar). */
export function evidenceForPrompt(chunks: EvidenceChunk[]): string {
  if (!chunks.length) return "No hay evidencia cargada para esta consulta.";
  return chunks
    .map(
      (c) =>
        `[${c.chunkId}] ${c.topic} — ${c.publisher} ${c.year}${c.grade ? `, nivel ${c.grade}` : ""}${c.stale ? ", REVISIÓN VENCIDA" : ""}\n${c.recommendation}`,
    )
    .join("\n\n");
}

const toCitation = (c: EvidenceChunk): EvidenceCitation => ({
  chunkId: c.chunkId,
  source: c.source,
  publisher: c.publisher,
  year: c.year,
  grade: c.grade,
  locator: c.locator,
  url: c.url,
  stale: c.stale,
});

/**
 * Verificación en el servidor: de los ids que citó el modelo se conservan solo los que existen en lo recuperado
 * (sin duplicados) y se devuelven como citas completas. Un id inventado se descarta. Esto asegura que la cita
 * es real; que el fragmento respalde la frase lo controla el profesional y, a escala, el set de casos.
 */
export function resolveCitations(ids: readonly string[], retrieved: readonly EvidenceChunk[]): EvidenceCitation[] {
  const byId = new Map(retrieved.map((c) => [c.chunkId, c]));
  const out: EvidenceCitation[] = [];
  for (const id of new Set(ids)) {
    const c = byId.get(id.trim());
    if (c) out.push(toCitation(c));
  }
  return out;
}
