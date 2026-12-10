/*
 * Medidas sobre la foto. La imagen trae una regla o etiqueta de largo conocido: el médico marca sus dos extremos
 * e indica cuánto mide de verdad (`refMm`), y marca los dos extremos de lo que quiere medir. Los puntos son
 * relativos (0..1); los mm los calcula el SERVIDOR con las dimensiones de la foto, no se confía en el cliente.
 *
 * La evaluación peor / igual / mejor la elige el médico. El agente de IA no la propone ni la infiere.
 */

export const ASSESSMENTS = ["peor", "igual", "mejor"] as const;
export type Assessment = (typeof ASSESSMENTS)[number];
export const MEASURE_KINDS = ["largo", "ancho", "diametro", "otro"] as const;
export type MeasureKind = (typeof MEASURE_KINDS)[number];

export interface Point {
  x: number;
  y: number;
}
export interface Segment {
  a: Point;
  b: Point;
}
export interface MeasurePoints {
  ref: Segment & { mm: number };
  target: Segment;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_REF_MM = 1000;
const MAX_RESULT_MM = 2000;
/** Una referencia más corta que esto (en fracción de la imagen) es un toque doble, no una regla. */
const MIN_REF_FRACTION = 0.02;

const isPoint = (p: unknown): p is Point => {
  const q = p as Point;
  return !!q && Number.isFinite(q.x) && Number.isFinite(q.y) && q.x >= 0 && q.x <= 1 && q.y >= 0 && q.y <= 1;
};
const isSegment = (s: unknown): s is Segment => !!s && isPoint((s as Segment).a) && isPoint((s as Segment).b);

/** Largo de un segmento en píxeles de la imagen. */
export const segmentPx = (s: Segment, width: number, height: number) => Math.hypot((s.b.x - s.a.x) * width, (s.b.y - s.a.y) * height);

/** mm del objetivo según la regla. */
export function measureMm(p: MeasurePoints, width: number, height: number): number {
  const ref = segmentPx(p.ref, width, height);
  return (segmentPx(p.target, width, height) / ref) * p.ref.mm;
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string; status: number };

export interface ParsedMeasurement {
  kind: MeasureKind;
  label: string;
  points: MeasurePoints;
  valueMm: number;
}

export function parseMeasurement(body: Record<string, unknown>, width: number, height: number): Parsed<ParsedMeasurement> {
  const fail = (error: string): Parsed<ParsedMeasurement> => ({ ok: false, error, status: 400 });
  if (!width || !height) return fail("La foto no tiene dimensiones guardadas: no se puede medir.");
  const kind = (MEASURE_KINDS as readonly string[]).includes(String(body.kind ?? "largo")) ? ((body.kind ?? "largo") as MeasureKind) : null;
  if (!kind) return fail("Tipo de medida inválido.");
  const label = typeof body.label === "string" ? body.label.trim().slice(0, 80) : "";
  const pts = body.points as { ref?: unknown; target?: unknown; refMm?: unknown } | undefined;
  const refMm = Number(pts?.refMm ?? (body as { refMm?: unknown }).refMm);
  if (!pts || !isSegment(pts.ref) || !isSegment(pts.target)) return fail("Marcá los dos extremos de la regla y los dos de lo que medís.");
  if (!Number.isFinite(refMm) || refMm <= 0 || refMm > MAX_REF_MM) return fail("Indicá cuánto mide la regla en mm (entre 0 y 1000).");
  const points: MeasurePoints = { ref: { ...pts.ref, mm: refMm }, target: pts.target };
  if (segmentPx(points.ref, width, height) < MIN_REF_FRACTION * Math.max(width, height)) return fail("Los extremos de la regla están muy juntos.");
  const valueMm = Math.round(measureMm(points, width, height) * 100) / 100;
  if (!(valueMm > 0) || valueMm > MAX_RESULT_MM) return fail("La medida no tiene sentido: revisá las marcas.");
  return { ok: true, value: { kind, label, points, valueMm } };
}

export interface ParsedAssessment {
  on: string;
  value: Assessment;
  note: string;
}

export function parseAssessment(body: Record<string, unknown>, today: string): Parsed<ParsedAssessment> {
  const value = (ASSESSMENTS as readonly string[]).includes(String(body.value)) ? (body.value as Assessment) : null;
  if (!value) return { ok: false, error: "Elegí peor, igual o mejor.", status: 400 };
  const on = typeof body.on === "string" && body.on ? body.on : today;
  if (!DATE.test(on) || Number.isNaN(Date.parse(`${on}T12:00:00Z`)) || on > today) return { ok: false, error: "Fecha inválida.", status: 400 };
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 500) : "";
  return { ok: true, value: { on, value, note } };
}
