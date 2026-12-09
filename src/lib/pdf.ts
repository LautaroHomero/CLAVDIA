/*
 * PDF de texto, sin dependencias: A4, Helvetica, con cortes de línea y de página. Alcanza para la
 * ficha de una visita; si alguna vez hace falta maquetar (logo, tablas), conviene una librería.
 */

export type PdfBlock = { text: string; size?: number; bold?: boolean; gap?: number };

const PAGE = { width: 595, height: 842, margin: 56 };

/** Caracteres de WinAnsi que no coinciden con Latin-1. Lo que no entra se reemplaza por "?". */
const WIN_ANSI: Record<string, number> = { "€": 0x80, "…": 0x85, "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95, "–": 0x96, "—": 0x97 };

/** Texto → cadena literal de PDF (los bytes no ASCII van como escapes octales). */
function literal(text: string): string {
  let out = "";
  for (const ch of text) {
    const code = WIN_ANSI[ch] ?? ch.codePointAt(0)!;
    if (code === 0x28 || code === 0x29 || code === 0x5c) out += `\\${ch}`;
    else if (code >= 0x20 && code < 0x7f) out += ch;
    else if (code >= 0x80 && code <= 0xff) out += `\\${code.toString(8)}`;
    else out += "?";
  }
  return `(${out})`;
}

/** Corta por palabras. El ancho medio de Helvetica es ~0,5 del cuerpo: alcanza sin métricas. */
export function wrap(text: string, size: number): string[] {
  const max = Math.floor((PAGE.width - PAGE.margin * 2) / (size * 0.52));
  return text.split("\n").flatMap((paragraph) => {
    const lines: string[] = [];
    let line = "";
    for (let word of paragraph.split(/\s+/).filter(Boolean)) {
      while (word.length > max) {
        if (line) lines.push(line);
        line = "";
        lines.push(word.slice(0, max));
        word = word.slice(max);
      }
      if (line && line.length + word.length + 1 > max) {
        lines.push(line);
        line = word;
      } else line = line ? `${line} ${word}` : word;
    }
    lines.push(line);
    return lines;
  });
}

export function textPdf(blocks: PdfBlock[]): Uint8Array<ArrayBuffer> {
  const pages: string[][] = [[]];
  let y = PAGE.height - PAGE.margin;
  for (const b of blocks) {
    const size = b.size ?? 11;
    y -= b.gap ?? 0;
    for (const line of wrap(b.text, size)) {
      if (y - size < PAGE.margin) {
        pages.push([]);
        y = PAGE.height - PAGE.margin;
      }
      y -= size * 1.45;
      pages[pages.length - 1].push(`BT /${b.bold ? "F2" : "F1"} ${size} Tf ${PAGE.margin} ${y.toFixed(1)} Td ${literal(line)} Tj ET`);
    }
  }

  // Objetos: 1 catálogo, 2 árbol de páginas, 3 y 4 fuentes; después, página + contenido por hoja.
  const font = (name: string) => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${5 + i * 2} 0 R`).join(" ")}] /Count ${pages.length} >>`,
    font("Helvetica"),
    font("Helvetica-Bold"),
    ...pages.flatMap((ops, i) => {
      const stream = ops.join("\n");
      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.width} ${PAGE.height}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`,
        `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
      ];
    }),
  ];

  // Todo el archivo es ASCII, así que la longitud en caracteres es la longitud en bytes.
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => {
    const at = pdf.length;
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("");
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}
