/**
 * Reconocer la obra social en lo que se escribió ("osde 310", "Swiss", "PAMI") y decidir si un
 * consultorio la atiende. Funciones puras, sin base: las usan el repo al guardar la ficha, los
 * endpoints y los tests.
 */

export interface InsurerRef {
  id: string;
  name: string;
  aliases: string[];
  /** null = catálogo común. Ante el mismo largo de coincidencia gana el catálogo. */
  organizationId?: string | null;
}

/** minúsculas, sin tildes, espacios simples: "  Medifé  Plata " → "medife plata". */
export const normCoverage = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

const PARTICULAR = new Set(["particular", "sin cobertura", "sin obra social", "ninguna", "no tiene", "no", "-"]);

/** ¿Lo escrito dice que no tiene cobertura? */
export const isParticular = (text: string) => PARTICULAR.has(normCoverage(text));

/**
 * La obra social que nombra el texto, y lo que sobra como plan: "OSDE 310" → OSDE + "310".
 * El nombre o un alias tiene que ser todo el texto o su comienzo seguido de un espacio (así
 * "OSDEPYM" no se confunde con OSDE). Si varios coinciden, gana el más largo.
 */
export function matchInsurer<T extends InsurerRef>(text: string, insurers: T[]): { insurer: T; plan: string } | null {
  const raw = text.trim().replace(/\s+/g, " ");
  const t = normCoverage(raw);
  if (!t || isParticular(t)) return null;
  let best: { insurer: T; len: number } | null = null;
  for (const ins of insurers) {
    for (const key of [ins.name, ...ins.aliases]) {
      const k = normCoverage(key);
      if (!k || !(t === k || t.startsWith(`${k} `))) continue;
      const better =
        !best || k.length > best.len || (k.length === best.len && !ins.organizationId && !!best.insurer.organizationId);
      if (better) best = { insurer: ins, len: k.length };
    }
  }
  if (!best) return null;
  // `normCoverage` conserva el largo de `raw` salvo por las tildes combinadas, que no aparecen en
  // texto escrito a mano (NFC): el resto se corta del original para no perder mayúsculas.
  return { insurer: best.insurer, plan: raw.slice(best.len).trim() };
}

/** Lo que se muestra: "OSDE 310", "PAMI". */
export const coverageLabel = (name: string, plan: string) => (plan.trim() ? `${name} ${plan.trim()}` : name);

export interface AcceptedInsurer extends InsurerRef {
  /** Vacío = todos los profesionales del consultorio. */
  providerIds: string[];
  copay: number | null;
  notes: string;
}

export type CoverageCheck =
  /** El paciente no tiene cobertura: el turno es particular. */
  | { status: "particular" }
  /** El consultorio todavía no cargó con qué obras sociales atiende: no se puede decir nada. */
  | { status: "unknown"; coverage: string }
  | { status: "accepted"; coverage: string; insurerName: string; copay: number | null; notes: string }
  /** El consultorio la atiende, pero no con este profesional. */
  | { status: "other_provider"; coverage: string; insurerName: string }
  /** El consultorio no la atiende: sería particular. */
  | { status: "not_accepted"; coverage: string };

/**
 * ¿Este profesional atiende la cobertura del paciente? Primero por la obra social reconocida de la
 * ficha; si la ficha no tiene una reconocida, por el texto contra las que carga el consultorio
 * (así también cuentan las que el consultorio agregó a mano).
 */
export function checkCoverage(
  accepted: AcceptedInsurer[],
  providerId: string | null,
  patient: { insurerId: string | null; coverage: string },
): CoverageCheck {
  const coverage = patient.coverage.trim();
  if (!patient.insurerId && (!coverage || isParticular(coverage))) return { status: "particular" };
  if (accepted.length === 0) return { status: "unknown", coverage };
  const hit =
    (patient.insurerId && accepted.find((a) => a.id === patient.insurerId)) ||
    (!patient.insurerId ? matchInsurer(coverage, accepted)?.insurer : undefined);
  if (!hit) return { status: "not_accepted", coverage };
  if (providerId && hit.providerIds.length > 0 && !hit.providerIds.includes(providerId)) {
    return { status: "other_provider", coverage, insurerName: hit.name };
  }
  return { status: "accepted", coverage, insurerName: hit.name, copay: hit.copay, notes: hit.notes };
}

/** Una línea para recepción o el paciente. */
export function coverageMessage(c: CoverageCheck, ars: (n: number) => string): string {
  switch (c.status) {
    case "particular":
      return "Particular";
    case "unknown":
      return c.coverage;
    case "accepted":
      return `Atiende ${c.coverage}${c.copay ? ` · copago ${ars(c.copay)}` : ""}${c.notes ? ` · ${c.notes}` : ""}`;
    case "other_provider":
      return `${c.insurerName}: el consultorio la atiende, pero no con este profesional. Sería particular.`;
    case "not_accepted":
      return `${c.coverage}: el consultorio no la atiende. Sería particular.`;
  }
}
