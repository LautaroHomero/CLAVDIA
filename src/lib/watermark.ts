import sharp from "sharp";

/*
 * Marca de agua diagonal sobre un JPEG, hecha con una fuente de puntos propia (5×7) dibujada como vectores:
 * no depende de las fuentes instaladas en el servidor (en un entorno sin fuentes el texto SVG sale vacío).
 */

// Cada glifo: 7 filas de 5 columnas ("#" = punto).
const FONT: Record<string, string[]> = {
  A: [".###.", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  B: ["####.", "#...#", "#...#", "####.", "#...#", "#...#", "####."],
  C: [".####", "#....", "#....", "#....", "#....", "#....", ".####"],
  D: ["####.", "#...#", "#...#", "#...#", "#...#", "#...#", "####."],
  E: ["#####", "#....", "#....", "####.", "#....", "#....", "#####"],
  F: ["#####", "#....", "#....", "####.", "#....", "#....", "#...."],
  G: [".####", "#....", "#....", "#.###", "#...#", "#...#", ".###."],
  H: ["#...#", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  I: ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "#####"],
  J: ["..###", "...#.", "...#.", "...#.", "...#.", "#..#.", ".##.."],
  K: ["#...#", "#..#.", "#.#..", "##...", "#.#..", "#..#.", "#...#"],
  L: ["#....", "#....", "#....", "#....", "#....", "#....", "#####"],
  M: ["#...#", "##.##", "#.#.#", "#.#.#", "#...#", "#...#", "#...#"],
  N: ["#...#", "##..#", "#.#.#", "#..##", "#...#", "#...#", "#...#"],
  O: [".###.", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  P: ["####.", "#...#", "#...#", "####.", "#....", "#....", "#...."],
  Q: [".###.", "#...#", "#...#", "#...#", "#.#.#", "#..#.", ".##.#"],
  R: ["####.", "#...#", "#...#", "####.", "#.#..", "#..#.", "#...#"],
  S: [".####", "#....", "#....", ".###.", "....#", "....#", "####."],
  T: ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "..#.."],
  U: ["#...#", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  V: ["#...#", "#...#", "#...#", "#...#", "#...#", ".#.#.", "..#.."],
  W: ["#...#", "#...#", "#...#", "#.#.#", "#.#.#", "##.##", "#...#"],
  X: ["#...#", "#...#", ".#.#.", "..#..", ".#.#.", "#...#", "#...#"],
  Y: ["#...#", "#...#", ".#.#.", "..#..", "..#..", "..#..", "..#.."],
  Z: ["#####", "....#", "...#.", "..#..", ".#...", "#....", "#####"],
  "0": [".###.", "#...#", "#..##", "#.#.#", "##..#", "#...#", ".###."],
  "1": ["..#..", ".##..", "..#..", "..#..", "..#..", "..#..", ".###."],
  "2": [".###.", "#...#", "....#", "...#.", "..#..", ".#...", "#####"],
  "3": ["####.", "....#", "....#", ".###.", "....#", "....#", "####."],
  "4": ["...#.", "..##.", ".#.#.", "#..#.", "#####", "...#.", "...#."],
  "5": ["#####", "#....", "####.", "....#", "....#", "#...#", ".###."],
  "6": ["..##.", ".#...", "#....", "####.", "#...#", "#...#", ".###."],
  "7": ["#####", "....#", "...#.", "..#..", ".#...", ".#...", ".#..."],
  "8": [".###.", "#...#", "#...#", ".###.", "#...#", "#...#", ".###."],
  "9": [".###.", "#...#", "#...#", ".####", "....#", "...#.", ".##.."],
  "-": [".....", ".....", ".....", "#####", ".....", ".....", "....."],
  "/": ["....#", "....#", "...#.", "..#..", ".#...", "#....", "#...."],
  ".": [".....", ".....", ".....", ".....", ".....", ".##..", ".##.."],
};
const G: Record<string, string> = Object.fromEntries(Object.entries(FONT).map(([k, v]) => [k, v.join("")]));

const W = 5;
const H = 7;

const clean = (t: string) =>
  t
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9\-/. ]/g, " ");

/** Path SVG con los píxeles del texto, empezando en (0,0), cada píxel de `px` de lado. */
function textPath(text: string, px: number): { d: string; width: number } {
  let x = 0;
  let d = "";
  for (const ch of clean(text)) {
    const g = G[ch];
    if (g && g.length === W * H) {
      for (let i = 0; i < g.length; i++) {
        if (g[i] === "#") d += `M${x + (i % W) * px} ${Math.floor(i / W) * px}h${px}v${px}h${-px}z`;
      }
    }
    x += (W + 1) * px;
  }
  return { d, width: x };
}

/** Devuelve el JPEG con el texto repetido en diagonal, claro con sombra para que se lea sobre fondos claros y oscuros. */
export async function watermarkJpeg(input: Buffer, text: string): Promise<Buffer> {
  const img = sharp(input);
  const { width = 0, height = 0 } = await img.metadata();
  if (!width || !height) throw new Error("Imagen inválida.");
  const px = Math.max(2, Math.round(Math.max(width, height) / 320));
  const { d, width: tw } = textPath(text, px);
  const gap = H * px * 5;
  const diag = Math.hypot(width, height);
  let lines = "";
  for (let y = -diag; y < diag * 2; y += gap) {
    for (let x = -tw; x < diag * 2; x += tw + px * 12) {
      lines += `<g transform="translate(${x} ${y})"><path d="${d}" fill="#000" fill-opacity="0.28" transform="translate(${px / 2} ${px / 2})"/><path d="${d}" fill="#fff" fill-opacity="0.42"/></g>`;
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><g transform="rotate(-28 ${width / 2} ${height / 2})">${lines}</g></svg>`;
  return img.composite([{ input: Buffer.from(svg), top: 0, left: 0 }]).jpeg({ quality: 82 }).toBuffer();
}
