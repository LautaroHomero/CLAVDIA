/**
 * Importación de pacientes desde un CSV (primer origen: el "Listado de pacientes"
 * que exporta consultorioMovil). Todo acá es PURO — sin base ni red — para poder
 * probarlo con datos de ejemplo. Cruzar contra la base (DNI ya existente) y
 * escribir es trabajo de `src/lib/domain/patient-import.ts`.
 *
 * Decisiones que salen del export real de consultorioMovil:
 *  - Trae BOM, CRLF y filas con la cola desalineada (a veces falta "Provincia"):
 *    las columnas importantes se buscan por NOMBRE de encabezado, no por posición.
 *  - "Financiador / Seguro" viene vacío; la obra social aparece en "Nro. Afiliado".
 *  - Fechas dd-mm-aaaa, celulares tipo "54911 5338…", emails repetidos entre
 *    familiares (por eso el email nunca es identidad).
 *  - Sin DNI válido no hay ficha: esas filas se devuelven aparte para completar.
 */
import { dniLooksValid, emailLooksValid, normalizeDni, phoneLooksValid } from "@/lib/domain/patients";

// ── CSV ────────────────────────────────────────────────────────────────────

/** Parser RFC 4180 mínimo: comillas, comillas escapadas, CRLF/LF, BOM, separador `,` o `;`. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const firstLine = src.split(/\r?\n/, 1)[0] ?? "";
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.some((v) => v.trim() !== "")) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((v) => v.trim() !== "")) rows.push(row);
  return rows;
}

// ── Normalizadores ─────────────────────────────────────────────────────────

const strip = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** "09-09-2023" / "9/9/2023" / "2023-09-09" → "2023-09-09"; vacío si no es una fecha real. */
export function normalizeBirthDate(raw: string, today = new Date()): string {
  const s = raw.trim();
  let y: number, m: number, d: number;
  let hit = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (hit) [d, m, y] = [Number(hit[1]), Number(hit[2]), Number(hit[3])];
  else if ((hit = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) [y, m, d] = [Number(hit[1]), Number(hit[2]), Number(hit[3])];
  else return "";
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return "";
  if (y < 1900 || dt.getTime() > today.getTime()) return "";
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Deja el teléfono legible y comparable con `normPhone` (últimos 8 dígitos). Vacío si no sirve. */
export function normalizePhone(raw: string): string {
  const t = raw.trim();
  return phoneLooksValid(t) ? t.replace(/\s+/g, " ") : "";
}

/** "PEREZ JUAN" → "Perez Juan"; respeta nombres ya bien escritos. */
export function titleCase(raw: string): string {
  const s = raw.trim().replace(/\s+/g, " ");
  if (s !== s.toUpperCase() && s !== s.toLowerCase()) return s;
  return s.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
}

/** Nombre vacío, de un carácter, o una letra repetida ("Ddd Dddddd"): fila de prueba. */
export function looksLikeJunkName(last: string, first: string): boolean {
  const flat = (strip(last) + strip(first)).replace(/\s/g, "");
  if (flat.length < 3) return true;
  return /^(.)\1+$/.test(flat) || /^(.)\1*$/.test(strip(last).replace(/\s/g, "")) && /^(.)\1*$/.test(strip(first).replace(/\s/g, ""));
}

/**
 * Cobertura a partir de "Financiador / Seguro" y "Nro. Afiliado". consultorioMovil suele
 * dejar el financiador vacío y poner la sigla en el afiliado ("OSMECON"), así que se juntan.
 */
export function buildCoverage(financiador: string, afiliado: string): string {
  const fin = financiador.trim();
  const aff = afiliado.trim();
  const finKey = strip(fin);
  const parts = [finKey.startsWith("particular") ? "Particular" : fin, aff].filter(Boolean);
  return parts.join(" ").trim() || "Particular";
}

// ── Columnas ───────────────────────────────────────────────────────────────

export type Field =
  | "lastName" | "firstName" | "birthDate" | "docType" | "dni" | "financiador"
  | "affiliate" | "email" | "mobile" | "homePhone";

/** Encabezados conocidos (ya sin tildes/puntuación) por campo. consultorioMovil es el primero. */
const HEADERS: Record<Field, string[]> = {
  lastName: ["apellido", "apellidos"],
  firstName: ["nombres", "nombre", "nombre s"],
  birthDate: ["fecha de nacimiento", "nacimiento", "fecha nacimiento", "f nacimiento"],
  docType: ["tipo de documento", "tipo documento", "tipo doc"],
  dni: ["numero de documento", "nro documento", "documento", "dni", "numero documento", "nro doc"],
  financiador: ["financiador seguro", "financiador", "obra social", "cobertura", "prepaga"],
  affiliate: ["nro afiliado", "numero de afiliado", "afiliado", "n afiliado"],
  email: ["email", "e mail", "correo", "correo electronico", "mail"],
  mobile: ["celular otro", "celular", "telefono celular", "movil", "telefono"],
  homePhone: ["telefono de casa", "telefono fijo", "tel fijo"],
};

export interface ColumnMap {
  index: Partial<Record<Field, number>>;
  /** Campos obligatorios que no se encontraron (si hay alguno, no se puede importar). */
  missing: Field[];
  /** Encabezados que no reconocimos (se ignoran; se muestran en la vista previa). */
  ignored: string[];
}

export function mapColumns(header: string[]): ColumnMap {
  const index: Partial<Record<Field, number>> = {};
  const used = new Set<number>();
  for (const field of Object.keys(HEADERS) as Field[]) {
    const wanted = HEADERS[field];
    const i = header.findIndex((h, n) => !used.has(n) && wanted.includes(strip(h)));
    if (i >= 0) {
      index[field] = i;
      used.add(i);
    }
  }
  const required: Field[] = ["lastName", "firstName", "dni"];
  return {
    index,
    missing: required.filter((f) => index[f] === undefined),
    ignored: header.filter((_, n) => !used.has(n)).map((h) => h.trim()).filter(Boolean),
  };
}

// ── Filas ──────────────────────────────────────────────────────────────────

export interface ImportRow {
  /** Línea en el archivo (la 2 es el primer paciente) para poder avisar "revisá la línea 57". */
  line: number;
  fullName: string;
  dni: string;
  dateOfBirth: string;
  phone: string;
  email: string;
  coverage: string;
}

export type SkipReason =
  | "sin_dni"          // no tiene documento
  | "dni_invalido"     // trae algo que no es un DNI de 7–8 dígitos (pasaporte, cédula…)
  | "dni_repetido"     // el mismo DNI ya apareció antes en el archivo
  | "fila_de_prueba"   // nombre vacío o tipo "Ddd Dddddd"
  | "sin_nombre";

export interface SkippedRow {
  line: number;
  reason: SkipReason;
  fullName: string;
  dni: string;
  docType: string;
}

export interface ParsedPatients {
  total: number;
  rows: ImportRow[];
  skipped: SkippedRow[];
  columns: ColumnMap;
  /** Cuántas filas traían email/celular/fecha que no pasaron la validación (se importan igual, sin ese dato). */
  droppedFields: { email: number; phone: number; birthDate: number };
  /** Emails que usan varios pacientes del archivo (típico: la familia comparte email). */
  sharedEmails: number;
}

export const MAX_IMPORT_ROWS = 20000;

export function parsePatientsCsv(text: string, today = new Date()): ParsedPatients {
  const all = parseCsv(text);
  const header = all[0] ?? [];
  const columns = mapColumns(header);
  const out: ParsedPatients = {
    total: Math.max(0, all.length - 1),
    rows: [],
    skipped: [],
    columns,
    droppedFields: { email: 0, phone: 0, birthDate: 0 },
    sharedEmails: 0,
  };
  if (columns.missing.length > 0) return out;

  const get = (r: string[], f: Field) => {
    const i = columns.index[f];
    return i === undefined ? "" : (r[i] ?? "").trim();
  };
  const seen = new Set<string>();
  const emailCount = new Map<string, number>();

  for (let n = 1; n < all.length && n <= MAX_IMPORT_ROWS; n++) {
    const r = all[n];
    const line = n + 1;
    const last = get(r, "lastName");
    const first = get(r, "firstName");
    const fullName = titleCase(`${first} ${last}`);
    const rawDni = get(r, "dni");
    const docType = get(r, "docType");
    const skip = (reason: SkipReason) => out.skipped.push({ line, reason, fullName, dni: rawDni, docType });

    if (!last && !first) { skip("sin_nombre"); continue; }
    if (!rawDni) { skip("sin_dni"); continue; }
    if (!dniLooksValid(rawDni)) { skip("dni_invalido"); continue; }
    if (looksLikeJunkName(last, first)) { skip("fila_de_prueba"); continue; }
    const dni = normalizeDni(rawDni);
    if (seen.has(dni)) { skip("dni_repetido"); continue; }
    seen.add(dni);

    const rawEmail = get(r, "email").toLowerCase();
    const email = rawEmail && emailLooksValid(rawEmail) ? rawEmail : "";
    if (rawEmail && !email) out.droppedFields.email++;
    if (email) emailCount.set(email, (emailCount.get(email) ?? 0) + 1);

    const rawPhone = get(r, "mobile") || get(r, "homePhone");
    const phone = normalizePhone(rawPhone);
    if (rawPhone && !phone) out.droppedFields.phone++;

    const rawBirth = get(r, "birthDate");
    const dateOfBirth = normalizeBirthDate(rawBirth, today);
    if (rawBirth && !dateOfBirth) out.droppedFields.birthDate++;

    out.rows.push({
      line,
      fullName,
      dni,
      dateOfBirth,
      phone,
      email,
      coverage: buildCoverage(get(r, "financiador"), get(r, "affiliate")),
    });
  }
  out.sharedEmails = [...emailCount.values()].filter((c) => c > 1).length;
  return out;
}

export const SKIP_LABELS: Record<SkipReason, string> = {
  sin_dni: "Sin DNI (completalo y volvé a subir)",
  dni_invalido: "Documento que no es un DNI de 7–8 dígitos",
  dni_repetido: "DNI repetido en el archivo",
  fila_de_prueba: "Parece una fila de prueba",
  sin_nombre: "Sin nombre",
};
