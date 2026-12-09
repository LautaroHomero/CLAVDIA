/**
 * Arma la consulta de búsqueda a partir del texto de la consulta (puro, sin base: se testea solo).
 * Fase 0: términos distintivos del texto unidos con OR para `to_tsquery('spanish', …)`; Postgres hace el
 * stemming y `ts_rank_cd` ordena por cuántos términos y cuán cerca. Cada término es solo letras y números,
 * así que no puede inyectar sintaxis de tsquery.
 */

// Palabras vacías del habla de consultorio (rioplatense) que no distinguen un tema de otro.
const STOP = new Set(
  `ahora algo algun alguna aqui aquel asi aunque bien cada casi como con cosa cosas cual cuando cuanto dale decir
   desde despues dice digamos donde dos ella ellos entonces era eran esa ese eso esta estaba estan estas este esto
   estos fue gracias hace hacer hago hasta hay hola igual lado les luego mas menos mismo mucho muy nada nunca otra
   otro para pero poco poder podes puede pues quedo que quiero sabe saber segun sea ser sido siempre sino solo tambien
   tanto tengo tiene todo todos tuve una unas uno unos usted vamos vez veo ver voy vos`.split(/\s+/),
);

const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

/** Términos más frecuentes (≥ 4 letras, sin vacías), hasta `max`. */
export function distinctiveTerms(text: string, max = 30): string[] {
  const count = new Map<string, number>();
  for (const w of fold(text).split(/[^a-z0-9ñ]+/)) {
    if (w.length < 4 || STOP.has(w) || /^\d+$/.test(w)) continue;
    count.set(w, (count.get(w) ?? 0) + 1);
  }
  return [...count.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, max)
    .map(([w]) => w);
}

/** `null` si no queda ningún término útil: en ese caso no se busca. */
export function buildTsQuery(...texts: string[]): string | null {
  const terms = distinctiveTerms(texts.join(" \n "));
  return terms.length ? terms.join(" | ") : null;
}
