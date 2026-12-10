/* Alineación de caras: la geometría que lleva una foto sobre otra. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { alignFaces, applySimilarity, cssTransform, fitSimilarity, toFrameSpace, type Pt } from "@/lib/align";

const face: Pt[] = [
  { x: 0.35, y: 0.4 }, { x: 0.45, y: 0.4 }, { x: 0.55, y: 0.4 }, { x: 0.65, y: 0.4 },
  { x: 0.5, y: 0.5 }, { x: 0.5, y: 0.58 }, { x: 0.25, y: 0.55 }, { x: 0.75, y: 0.55 },
];
const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test("recupera escala, giro y traslación conocidos", () => {
  const truth = { s: 1.3, theta: 0.2, tx: 0.1, ty: -0.05 };
  const dst = face.map((p) => applySimilarity(truth, p));
  const t = fitSimilarity(face, dst)!;
  close(t.s, 1.3);
  close(t.theta, 0.2);
  close(t.tx, 0.1);
  close(t.ty, -0.05);
});

test("puntos iguales dan la identidad", () => {
  const t = fitSimilarity(face, face)!;
  close(t.s, 1);
  close(t.theta, 0);
  close(t.tx, 0);
});

test("sin puntos suficientes o todos en el mismo lugar no hay ajuste", () => {
  assert.equal(fitSimilarity([{ x: 0, y: 0 }], [{ x: 1, y: 1 }]), null);
  assert.equal(fitSimilarity([{ x: 1, y: 1 }, { x: 1, y: 1 }], [{ x: 0, y: 0 }, { x: 2, y: 2 }]), null);
});

test("la misma cara más chica y corrida en otra foto queda alineada sobre la primera", () => {
  const b = face.map((p) => ({ x: 0.5 + (p.x - 0.5) * 0.8 + 0.05, y: 0.5 + (p.y - 0.5) * 0.8 - 0.03 }));
  const r = alignFaces(face, 4 / 3, b, 4 / 3)!;
  assert.ok(r && r.rms < 1e-9);
  close(r.transform.s, 0.8, 1e-6);
});

test("fotos de distinta proporción: el recorte object-cover se tiene en cuenta", () => {
  // Una foto vertical 3:4 en un recuadro 4:3 llena el ancho y se recorta arriba y abajo.
  const [p] = toFrameSpace([{ x: 0.5, y: 0.5 }], 3 / 4);
  close(p.x, (4 / 3) / 2);
  close(p.y, 0.5);
  const [q] = toFrameSpace([{ x: 0, y: 0 }], 3 / 4);
  assert.ok(q.y < 0); // el borde de arriba queda fuera del recuadro
});

test("rechaza ajustes que no son creíbles: cara 3 veces más grande o muy girada", () => {
  const big = face.map((p) => ({ x: 0.5 + (p.x - 0.5) * 3, y: 0.5 + (p.y - 0.5) * 3 }));
  assert.equal(alignFaces(face, 4 / 3, big, 4 / 3), null);
  const turned = face.map((p) => applySimilarity({ s: 1, theta: 1.2, tx: 0, ty: 0 }, p));
  assert.equal(alignFaces(face, 4 / 3, turned, 4 / 3), null);
});

test("el CSS lleva traslación en %, giro en grados y escala", () => {
  const css = cssTransform({ s: 0.8, theta: Math.PI / 6, tx: 0.2, ty: 0.1 });
  assert.match(css, /^translate\(15\.000%, 10\.000%\) rotate\(30\.000deg\) scale\(0\.80000\)$/);
});
