/*
 * Alineación de dos fotos por la cara. La detección de puntos (MediaPipe Face Landmarker) corre en el navegador y
 * la foto no sale del dispositivo; acá vive solo la geometría: ajustar una similitud (escala + rotación +
 * traslación) entre los puntos estables de la cara de una foto y los de la otra, en el espacio del recuadro del
 * comparador, y expresarla como transform de CSS.
 */

export interface Pt {
  x: number;
  y: number;
}

/**
 * Puntos de la malla de 478 que no se mueven con la expresión: comisuras externas e internas de los ojos,
 * puente y punta de la nariz, y los bordes de la cara a la altura de los pómulos. No se usa la boca ni las cejas
 * (cambian con el gesto y con el tratamiento, que es justo lo que se quiere comparar).
 */
export const ALIGN_POINTS = [33, 133, 362, 263, 6, 1, 234, 454] as const;

export interface Similarity {
  /** Escala. */
  s: number;
  /** Rotación en radianes (y hacia abajo, como CSS). */
  theta: number;
  tx: number;
  ty: number;
}

/** Mínimos cuadrados cerrado (Umeyama 2D). Devuelve la similitud que lleva `src` sobre `dst`. */
export function fitSimilarity(src: Pt[], dst: Pt[]): Similarity | null {
  const n = src.length;
  if (n < 2 || dst.length !== n) return null;
  const c = (p: Pt[]) => ({ x: p.reduce((a, q) => a + q.x, 0) / n, y: p.reduce((a, q) => a + q.y, 0) / n });
  const cs = c(src);
  const cd = c(dst);
  let dot = 0;
  let cross = 0;
  let norm = 0;
  for (let i = 0; i < n; i++) {
    const sx = src[i].x - cs.x;
    const sy = src[i].y - cs.y;
    const dx = dst[i].x - cd.x;
    const dy = dst[i].y - cd.y;
    dot += sx * dx + sy * dy;
    cross += sx * dy - sy * dx;
    norm += sx * sx + sy * sy;
  }
  if (norm < 1e-12) return null;
  const s = Math.hypot(dot, cross) / norm;
  const theta = Math.atan2(cross, dot);
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  return { s, theta, tx: cd.x - s * (cos * cs.x - sin * cs.y), ty: cd.y - s * (sin * cs.x + cos * cs.y) };
}

export const applySimilarity = (t: Similarity, p: Pt): Pt => ({
  x: t.s * (Math.cos(t.theta) * p.x - Math.sin(t.theta) * p.y) + t.tx,
  y: t.s * (Math.sin(t.theta) * p.x + Math.cos(t.theta) * p.y) + t.ty,
});

/** Proporción (ancho / alto) del recuadro del comparador. */
export const FRAME_ASPECT = 4 / 3;

/**
 * Pasa puntos normalizados de una imagen (0..1) al espacio métrico del recuadro: el alto del recuadro vale 1 y el
 * ancho vale `frame`. La imagen se ve con object-cover, así que se recorta/centra igual que en pantalla.
 */
export function toFrameSpace(points: Pt[], imageAspect: number, frame = FRAME_ASPECT): Pt[] {
  const wide = imageAspect > frame;
  const sx = wide ? imageAspect / frame : 1;
  const sy = wide ? 1 : frame / imageAspect;
  const ox = (1 - sx) / 2;
  const oy = (1 - sy) / 2;
  return points.map((p) => ({ x: (ox + p.x * sx) * frame, y: oy + p.y * sy }));
}

export interface Alignment {
  transform: Similarity;
  /** Error medio de los puntos después de alinear, en alto de recuadro (0,02 = 2 % del alto). */
  rms: number;
}

/** Lleva la cara de A sobre la de B. `null` si los puntos no sirven o el ajuste no es creíble. */
export function alignFaces(a: Pt[], aspectA: number, b: Pt[], aspectB: number, frame = FRAME_ASPECT): Alignment | null {
  const pa = toFrameSpace(a, aspectA, frame);
  const pb = toFrameSpace(b, aspectB, frame);
  const t = fitSimilarity(pa, pb);
  if (!t) return null;
  // Una cara que cambia 2,5× de tamaño o se da vuelta no es la misma toma: mejor no tocar nada.
  if (t.s < 0.4 || t.s > 2.5 || Math.abs(t.theta) > Math.PI / 4) return null;
  const rms = Math.sqrt(pa.reduce((acc, p, i) => acc + (applySimilarity(t, p).x - pb[i].x) ** 2 + (applySimilarity(t, p).y - pb[i].y) ** 2, 0) / pa.length);
  return rms > 0.08 ? null : { transform: t, rms };
}

/** CSS para el elemento A (que cubre el recuadro, con `transform-origin: 0 0`). */
export function cssTransform(t: Similarity, frame = FRAME_ASPECT): string {
  const deg = (t.theta * 180) / Math.PI;
  // En el espacio métrico 1 = alto del recuadro: la traslación en x, en % del ancho, se divide por `frame`.
  return `translate(${((t.tx / frame) * 100).toFixed(3)}%, ${(t.ty * 100).toFixed(3)}%) rotate(${deg.toFixed(3)}deg) scale(${t.s.toFixed(5)})`;
}
