/** Cita de evidencia que acompaña una sugerencia de la IA. Se guarda completa junto a la sugerencia. */
export interface EvidenceCitation {
  chunkId: string;
  /** Título de la fuente: "Guidelines of care for the management of acne vulgaris". */
  source: string;
  /** Quién la publica: "AAD", "NICE", "SAD"... */
  publisher: string;
  /** Año de publicación (de `published_on`). */
  year: string;
  /** Nivel de evidencia o fuerza de recomendación, como lo da la fuente. */
  grade: string;
  /** Sección o página dentro de la fuente. */
  locator: string;
  url: string;
  /** La fuente pasó su fecha de revisión: el profesional tiene que tomarla con cuidado. */
  stale: boolean;
}

/** Fragmento recuperado de la base, listo para ponerlo en el prompt. */
export interface EvidenceChunk extends EvidenceCitation {
  topic: string;
  recommendation: string;
}
