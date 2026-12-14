/**
 * Importar pacientes desde un CSV de otro sistema (primero: consultorioMovil).
 *
 * Reglas que protegen a los pacientes (la autorización de rol se chequea en cada caller):
 *  - Identidad = DNI. Sin DNI válido no hay ficha: esas filas se devuelven para completar.
 *  - Una ficha que YA existe en la plataforma no se modifica nunca: ni teléfono ni email ni nada.
 *    Si el archivo pudiera completarle el contacto, quien importa podría "reclamarla" por
 *    autogestión (el reclamo exige que email y teléfono coincidan con los de la ficha).
 *  - Para sumar una ficha de OTRO consultorio hace falta que el nombre del archivo coincida con el
 *    de la ficha. Si no, no se vincula: así no se puede enumerar ni "juntar" fichas ajenas subiendo
 *    una lista de DNI cualquiera.
 *  - La vista previa no revela cuántos DNI existen en otros consultorios: solo cuenta lo que ya es
 *    de este consultorio.
 *  - No se crean logins ni se manda ningún aviso: el paciente entra con "Olvidé mi contraseña" cuando el
 *    consultorio lo invite.
 */
import {
  applyPatientImport,
  ImportBusyError,
  lookupPatientsByDni,
  type ApplyResult,
  type ExistingPatient,
} from "@/lib/db/import-repo";
import {
  MAX_IMPORT_ROWS,
  parsePatientsCsv,
  SKIP_LABELS,
  type ImportRow,
  type ParsedPatients,
  type SkippedRow,
  type SkipReason,
} from "@/lib/import/patients-csv";

export const MAX_IMPORT_BYTES = 8 * 1024 * 1024;

const tokens = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 1);

/** ¿Es la misma persona? Alcanza con que compartan nombre y apellido (en cualquier orden). */
export function sameNameLoosely(a: string, b: string): boolean {
  const ta = new Set(tokens(a));
  const tb = tokens(b);
  if (ta.size === 0 || tb.length === 0) return false;
  const shared = tb.filter((t) => ta.has(t)).length;
  return shared >= Math.min(2, ta.size, tb.length);
}

export type ImportSkipReason = SkipReason | "dni_otro_nombre";

export interface ImportPlan {
  parsed: ParsedPatients;
  /** Fichas nuevas para crear. */
  create: ImportRow[];
  /** Ya son pacientes de este consultorio: no se toca nada. */
  alreadyHere: ImportRow[];
  /** Existen en la plataforma y el nombre coincide: se suman al consultorio sin modificarlas. */
  link: { row: ImportRow; patientId: string }[];
  skipped: (Omit<SkippedRow, "reason"> & { reason: ImportSkipReason })[];
}

export async function planPatientImport(text: string, orgId: string): Promise<ImportPlan> {
  const parsed = parsePatientsCsv(text);
  const existing = await lookupPatientsByDni(parsed.rows.map((r) => r.dni), orgId);
  const plan: ImportPlan = { parsed, create: [], alreadyHere: [], link: [], skipped: [...parsed.skipped] };
  for (const row of parsed.rows) {
    const e: ExistingPatient | undefined = existing.get(row.dni);
    if (!e) plan.create.push(row);
    else if (e.inOrg) plan.alreadyHere.push(row);
    else if (sameNameLoosely(row.fullName, e.fullName)) plan.link.push({ row, patientId: e.id });
    else {
      plan.skipped.push({ line: row.line, reason: "dni_otro_nombre", fullName: row.fullName, dni: row.dni, docType: "" });
    }
  }
  return plan;
}

export const SKIP_TEXT: Record<ImportSkipReason, string> = {
  ...SKIP_LABELS,
  dni_otro_nombre: "Ese DNI ya está en la plataforma con otro nombre (revisalo a mano)",
};

export interface ImportPreview {
  ok: true;
  totalRows: number;
  /** Pacientes que se van a sumar al consultorio (nuevos + ya existentes en la plataforma). */
  willAdd: number;
  alreadyHere: number;
  skipped: { reason: ImportSkipReason; label: string; count: number; examples: { line: number; name: string }[] }[];
  warnings: string[];
  ignoredColumns: string[];
}

/** `code` deja que la pantalla muestre el error que corresponde (formato, columnas, archivo vacío…). */
export type ImportErrorCode = "vacio" | "columnas" | "demasiadas_filas" | "en_curso" | "nada_nuevo";
export type ImportFailure = { ok: false; error: string; code?: ImportErrorCode };
export type ImportPreviewResult = ImportPreview | ImportFailure;

export function checkImportInput(text: unknown): ImportFailure | null {
  if (typeof text !== "string" || !text.trim()) return { ok: false, error: "El archivo está vacío.", code: "vacio" };
  if (text.length > MAX_IMPORT_BYTES) return { ok: false, error: "El archivo es muy grande (máximo 8 MB)." };
  return null;
}

export async function previewPatientImport(text: string, orgId: string): Promise<ImportPreviewResult> {
  return previewFromPlan(await planPatientImport(text, orgId));
}

function previewFromPlan(plan: ImportPlan): ImportPreviewResult {
  const { parsed } = plan;
  if (parsed.columns.missing.length > 0) {
    const names: Record<string, string> = { lastName: "Apellido", firstName: "Nombres", dni: "Número de documento" };
    return {
      ok: false,
      error: `No encuentro estas columnas en el archivo: ${parsed.columns.missing.map((m) => names[m] ?? m).join(", ")}. ¿Es el listado de pacientes?`,
      code: "columnas",
    };
  }
  if (parsed.total === 0) {
    return { ok: false, error: "El archivo tiene los títulos de las columnas pero ninguna fila con pacientes.", code: "vacio" };
  }
  if (parsed.total > MAX_IMPORT_ROWS) {
    return {
      ok: false,
      error: `El archivo tiene ${parsed.total} filas; el máximo por importación es ${MAX_IMPORT_ROWS}. Partilo en dos.`,
      code: "demasiadas_filas",
    };
  }

  const byReason = new Map<ImportSkipReason, typeof plan.skipped>();
  for (const s of plan.skipped) byReason.set(s.reason, [...(byReason.get(s.reason) ?? []), s]);
  const skipped = [...byReason.entries()]
    .map(([reason, list]) => ({
      reason,
      label: SKIP_TEXT[reason],
      count: list.length,
      examples: list.slice(0, 5).map((s) => ({ line: s.line, name: s.fullName })),
    }))
    .sort((a, b) => b.count - a.count);

  const warnings: string[] = [];
  const d = parsed.droppedFields;
  if (d.email) warnings.push(`${d.email} emails no parecen válidos y se importan sin email.`);
  if (d.phone) warnings.push(`${d.phone} teléfonos no parecen válidos y se importan sin teléfono.`);
  if (d.birthDate) warnings.push(`${d.birthDate} fechas de nacimiento no se pudieron leer y quedan vacías.`);
  if (parsed.sharedEmails) warnings.push(`${parsed.sharedEmails} emails los comparten varios pacientes (familias). Se guardan igual; cada paciente entra con su DNI.`);

  return {
    ok: true,
    totalRows: parsed.total,
    willAdd: plan.create.length + plan.link.length,
    alreadyHere: plan.alreadyHere.length,
    skipped,
    warnings,
    ignoredColumns: parsed.columns.ignored,
  };
}

/** Tope de filas que se devuelven para descargar (el resto igual se cuenta en `skipped`). */
const MAX_SKIPPED_ROWS = 20000;

export interface SkippedImportRow {
  line: number;
  name: string;
  dni: string;
  label: string;
}

export interface ApplyImportResult {
  ok: true;
  batchId: string;
  added: number;
  alreadyHere: number;
  skipped: number;
  /** Las filas que quedaron afuera, para que quien importa las corrija y las suba de nuevo. */
  skippedRows: SkippedImportRow[];
}

/** Recalcula el plan en el servidor (no confía en lo que mostró la vista previa) y lo aplica en un lote. */
export async function applyPatientImportFromCsv(
  text: string,
  filename: string,
  actor: { userId: string; name: string; orgId: string },
): Promise<ApplyImportResult | ImportFailure> {
  const plan = await planPatientImport(text, actor.orgId);
  const preview = previewFromPlan(plan);
  if (!preview.ok) return preview;
  if (plan.create.length + plan.link.length === 0) {
    return { ok: false, error: "No hay pacientes nuevos para importar: todos ya están en este consultorio.", code: "nada_nuevo" };
  }
  const today = new Date().toISOString().slice(0, 10);
  let res: ApplyResult;
  try {
    res = await applyPatientImport({
    orgId: actor.orgId,
    userId: actor.userId,
    userName: actor.name,
    filename,
    create: plan.create.map((r) => ({
      fullName: r.fullName,
      dni: r.dni,
      dateOfBirth: r.dateOfBirth,
      phone: r.phone,
      email: r.email,
      coverage: r.coverage,
    })),
    link: plan.link.map((l) => l.patientId),
    summary: {
      filas: preview.totalRows,
      agregados: plan.create.length + plan.link.length,
      yaEstaban: plan.alreadyHere.length,
      omitidos: plan.skipped.length,
    },
    note: `Importado desde un archivo CSV el ${today}.`,
    });
  } catch (e) {
    if (e instanceof ImportBusyError) {
      return { ok: false, error: "Ya hay una importación en curso en este consultorio. Esperá a que termine.", code: "en_curso" };
    }
    throw e;
  }
  return {
    ok: true,
    batchId: res.batchId,
    added: res.created + res.linked,
    alreadyHere: plan.alreadyHere.length,
    skipped: plan.skipped.length,
    skippedRows: plan.skipped.slice(0, MAX_SKIPPED_ROWS).map((r) => ({ line: r.line, name: r.fullName, dni: r.dni, label: SKIP_TEXT[r.reason] })),
  };
}
