"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FileTextIcon, UploadSimpleIcon, UsersIcon } from "@phosphor-icons/react";
import { fmtBytes, fmtNum, Problem, ProgressBar, Stage, xhrSend } from "./import-ui";
import { BIG, Row, Section } from "./page-ui";
import { BTN, BTN_DARK, fmtDateTime } from "./system-shared";

/*
 * Importar pacientes desde un CSV de otro sistema (solo administración). Pasos: Qué traer → Revisar → Listo.
 * Nada se guarda hasta que se confirma; todo lo que puede salir mal tiene su pantalla (formato, tamaño, archivo
 * vacío o dañado, columnas, conexión, sesión, permiso, otra importación en curso, fallas del servidor).
 */

const MAX_BYTES = 8 * 1024 * 1024; // igual que MAX_IMPORT_BYTES del servidor

interface Preview {
  totalRows: number;
  willAdd: number;
  alreadyHere: number;
  skipped: { reason: string; label: string; count: number; examples: { line: number; name: string }[] }[];
  warnings: string[];
  ignoredColumns: string[];
}
interface SkippedRow {
  line: number;
  name: string;
  dni: string;
  label: string;
}
interface Applied {
  batchId: string;
  added: number;
  alreadyHere: number;
  skipped: number;
  skippedRows: SkippedRow[];
}
interface Batch {
  id: string;
  filename: string;
  createdAt: string;
  createdByName: string;
  summary: Record<string, number>;
  undoneAt: string | null;
  canUndo: boolean;
}
interface ApiBody {
  ok?: boolean;
  error?: string;
  code?: string;
}

type Phase = "elegir" | "subiendo" | "analizando" | "revisar" | "importando" | "listo" | "deshecha" | "problema";
type FailKind =
  | "formato"
  | "tamano"
  | "vacio"
  | "ilegible"
  | "columnas"
  | "demasiadas"
  | "subida"
  | "sesion"
  | "permiso"
  | "en_curso"
  | "todo_existe"
  | "falla"
  | "incierto";
interface Fail {
  kind: FailKind;
  /** En qué paso pasó (0 Qué traer · 1 Revisar · 2 Listo). */
  at: 0 | 1 | 2;
  detail?: string;
}

const STEPS = ["Qué traer", "Revisar", "Listo"];
const stepOf = (phase: Phase, fail: Fail | null) =>
  phase === "problema" ? (fail?.at ?? 0) : phase === "revisar" || phase === "importando" ? 1 : phase === "listo" || phase === "deshecha" ? 2 : 0;

/** Una celda de CSV a salvo de fórmulas de planilla (=, +, -, @) y de comas o comillas adentro. */
const cell = (v: string | number) => {
  const s = String(v);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

function downloadSkipped(rows: SkippedRow[]) {
  const csv = ["linea,nombre,dni,motivo", ...rows.map((r) => [r.line, r.name, r.dni, r.label].map(cell).join(","))].join("\r\n");
  const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "filas-sin-importar.csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ImportPatientsPanel({ onDone, onGoPatients }: { onDone: (msg: string) => void; onGoPatients?: () => void }) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<Phase>("elegir");
  const [fail, setFail] = useState<Fail | null>(null);
  const [file, setFile] = useState<{ name: string; size: number } | null>(null);
  const [csv, setCsv] = useState("");
  const [pct, setPct] = useState(0);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [result, setResult] = useState<Applied | null>(null);
  const [undone, setUndone] = useState<{ removed: number; kept: number } | null>(null);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [confirmUndo, setConfirmUndo] = useState<Batch | null>(null);
  const [undoBusy, setUndoBusy] = useState(false);
  const [undoError, setUndoError] = useState("");

  const loadBatches = useCallback(async () => {
    try {
      const d = await (await fetch("/api/imports/patients", { cache: "no-store" })).json();
      if (d.ok) setBatches(d.batches);
    } catch {
      /* sin historial: no bloquea importar */
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadBatches();
  }, [loadBatches]);

  const reset = () => {
    setPhase("elegir");
    setFail(null);
    setFile(null);
    setCsv("");
    setPct(0);
    setPreview(null);
    setResult(null);
    setUndone(null);
    if (fileRef.current) fileRef.current.value = "";
  };
  const problem = (f: Fail) => {
    setFail(f);
    setPhase("problema");
  };

  /** Lo que respondió el servidor cuando no salió bien, traducido al problema que corresponde. */
  function classify(status: number, body: ApiBody | null, at: 0 | 1): Fail {
    if (status === 0) return { kind: at === 0 ? "subida" : "incierto", at };
    if (status === 401) return { kind: "sesion", at };
    if (status === 403) return { kind: "permiso", at };
    if (status === 409 || body?.code === "en_curso") return { kind: "en_curso", at };
    if (body?.code === "vacio") return { kind: "vacio", at, detail: body.error };
    if (body?.code === "columnas") return { kind: "columnas", at, detail: body.error };
    if (body?.code === "demasiadas_filas") return { kind: "demasiadas", at, detail: body.error };
    if (body?.code === "nada_nuevo") return { kind: "todo_existe", at };
    if (status === 413) return { kind: "tamano", at };
    return { kind: "falla", at, detail: body?.error };
  }

  async function pick(f: File | undefined) {
    if (!f) return;
    setPreview(null);
    setResult(null);
    setFile({ name: f.name, size: f.size });
    if (!/\.csv$/i.test(f.name) && f.type !== "text/csv") return problem({ kind: "formato", at: 0 });
    if (f.size > MAX_BYTES) return problem({ kind: "tamano", at: 0 });
    const text = await f.text();
    if (!text.trim()) return problem({ kind: "vacio", at: 0 });
    // Un CSV guardado en otra codificación muestra «�» donde van los acentos: mejor frenar que importar nombres rotos.
    const bad = (text.match(/�/g) ?? []).length;
    if (bad > 20 && bad / text.length > 0.002) return problem({ kind: "ilegible", at: 0 });
    setCsv(text);
    await runPreview(text, f.name);
  }

  async function runPreview(text: string, name: string) {
    setPct(0);
    setPhase("subiendo");
    const r = await xhrSend<Preview & ApiBody>("POST", "/api/imports/patients", JSON.stringify({ csv: text, filename: name, mode: "preview" }), {
      contentType: "application/json",
      onProgress: setPct,
      onUploaded: () => setPhase("analizando"),
    });
    if (!r.json?.ok) return problem(classify(r.status, r.json, 0));
    if (r.json.willAdd === 0) {
      setPreview(r.json);
      return problem({ kind: "todo_existe", at: 0 });
    }
    setPreview(r.json);
    setPhase("revisar");
  }

  async function apply() {
    setPhase("importando");
    let status = 0;
    let body: (Applied & ApiBody) | null = null;
    try {
      const res = await fetch("/api/imports/patients", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ csv, filename: file?.name ?? "", mode: "apply" }),
      });
      status = res.status;
      body = await res.json().catch(() => null);
    } catch {
      /* sin respuesta: puede que haya llegado a guardarse */
    }
    if (!body?.ok) {
      void loadBatches();
      return problem(classify(status, body, 1));
    }
    setResult(body);
    setPhase("listo");
    onDone(`Importé ${fmtNum(body.added)} pacientes.`);
    void loadBatches();
    router.refresh();
  }

  async function undo(b: Batch) {
    setUndoBusy(true);
    setUndoError("");
    const r = await fetch(`/api/imports/patients/${b.id}`, { method: "DELETE" })
      .then((x) => x.json())
      .catch(() => ({ ok: false, error: "No se pudo conectar. Probá de nuevo." }));
    setUndoBusy(false);
    setConfirmUndo(null);
    if (!r.ok) return setUndoError(r.error ?? "No se pudo deshacer.");
    void loadBatches();
    router.refresh();
    if (result?.batchId === b.id) {
      setUndone({ removed: r.removed, kept: r.kept });
      setPhase("deshecha");
    } else {
      onDone(r.kept ? `Deshice la importación. ${r.kept} pacientes se quedaron porque ya tienen actividad.` : "Deshice la importación.");
    }
  }

  const step = stepOf(phase, fail);
  const retry = (
    <button type="button" className={`${BTN_DARK} ${BIG}`} onClick={reset}>
      Elegir otro archivo
    </button>
  );
  const skippedTotal = preview?.skipped.reduce((a, s) => a + s.count, 0) ?? 0;

  return (
    <>
      <ol className="flex flex-wrap gap-x-5 gap-y-2" aria-label="Pasos">
        {STEPS.map((label, i) => (
          <li key={label} aria-current={i === step ? "step" : undefined} className={`flex items-center gap-2 text-[13px] ${i === step ? "text-fg" : i < step ? "text-neutral-300" : "text-neutral-500"}`}>
            <span
              className={`flex h-5 w-5 items-center justify-center rounded-full border text-[11px] font-medium ${
                i === step ? "border-fg bg-fg text-bg" : i < step ? "border-fg" : "border-neutral-600"
              }`}
            >
              {i + 1}
            </span>
            {label}
          </li>
        ))}
      </ol>

      {phase === "elegir" && (
        <Section title="Qué querés traer" description="Primero cargá los pacientes. Después, sus historias desde cada ficha.">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-2 rounded-xl border border-fg p-4 light:rounded-[14px] light:border-transparent light:bg-surface light:ring-2 light:ring-fg" aria-current="true">
              <UsersIcon size={22} aria-hidden />
              <b className="text-[15px] font-medium">Lista de pacientes</b>
              <span className="text-[12.5px] leading-normal text-neutral-500">Un archivo CSV con nombre, DNI, contacto y obra social.</span>
            </div>
            <div className="flex flex-col gap-2 rounded-xl border border-neutral-800 p-4 light:rounded-[14px] light:border-transparent light:bg-surface">
              <FileTextIcon size={22} aria-hidden />
              <b className="text-[15px] font-medium">Historias clínicas</b>
              <span className="text-[12.5px] leading-normal text-neutral-500">
                Se suben desde la ficha de cada paciente, para que queden ligadas a la persona correcta.
              </span>
              {onGoPatients && (
                <button type="button" className={`${BTN} ${BIG} self-start`} onClick={onGoPatients}>
                  Ir a Pacientes
                </button>
              )}
            </div>
          </div>
          <label
            className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-neutral-600 px-5 py-7 text-center text-[13.5px] text-neutral-400 transition-colors hover:border-fg"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              void pick(e.dataTransfer.files?.[0]);
            }}
          >
            <UploadSimpleIcon size={22} aria-hidden />
            <span className="text-[14.5px] font-medium text-fg">Arrastrá el archivo acá o elegilo</span>
            <span>Un CSV de hasta 8 MB. Funciona con el «Listado de pacientes» de consultorioMovil y con cualquier planilla con Apellido, Nombres y Número de documento.</span>
            <input ref={fileRef} type="file" accept=".csv,text/csv" aria-label="Archivo CSV de pacientes" className="sr-only" onChange={(e) => void pick(e.target.files?.[0])} />
          </label>
          <p className="text-[12.5px] leading-normal text-neutral-500">
            Los datos de salud se guardan cifrados y solo los ve tu consultorio. El archivo no se guarda: se lee, se revisa y se descarta.
          </p>
        </Section>
      )}

      {phase === "subiendo" && file && (
        <Section title="Subiendo tu archivo" description="Esperá a que termine de subir.">
          <FileLine name={file.name} meta={`${fmtBytes(file.size)} · CSV`} />
          <ProgressBar pct={pct} label="Progreso de la subida" />
          <p className="text-[12.5px] text-neutral-500">Subiendo… {Math.round(pct)} %. El archivo viaja cifrado: no cierres esta pestaña.</p>
        </Section>
      )}

      {phase === "analizando" && file && (
        <Section title="Leyendo tu archivo" description="Revisamos que esté todo bien antes de guardar nada.">
          <div>
            <Stage state="done" title="Archivo recibido" detail={`${file.name} · ${fmtBytes(file.size)}`} />
            <Stage state="now" title="Reconociendo las columnas y buscando pacientes repetidos" detail="Comparamos los DNI con los que ya tenés cargados" />
            <Stage state="todo" title="Preparando el resumen" />
          </div>
          <ProgressBar label="Analizando el archivo" />
        </Section>
      )}

      {phase === "revisar" && preview && (
        <>
          <Section title="Lo que encontramos" description={`${file?.name ?? "Archivo"} · ${fmtNum(preview.totalRows)} filas.`}>
            <div className="grid gap-2 sm:grid-cols-3">
              <Stat n={preview.willAdd} label="se van a sumar" strong />
              <Stat n={preview.alreadyHere} label="ya son pacientes tuyos" />
              <Stat n={skippedTotal} label="quedan afuera" />
            </div>
            {preview.skipped.length > 0 && (
              <details className="rounded-lg border border-neutral-800 px-3 py-2 text-[13px] light:rounded-[14px] light:border-transparent light:bg-surface" open>
                <summary className="cursor-pointer text-neutral-300">Qué queda afuera y por qué</summary>
                <ul className="mt-2 flex flex-col gap-2">
                  {preview.skipped.map((s) => (
                    <li key={s.reason}>
                      <span className="font-medium">{fmtNum(s.count)}</span> · {s.label}
                      <span className="block text-[12px] text-neutral-500">Por ejemplo, línea {s.examples.map((e) => e.line).join(", ")} del archivo.</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {preview.warnings.length > 0 && (
              <ul className="list-disc pl-5 text-[12.5px] leading-normal text-neutral-400">
                {preview.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            )}
            <p className="text-[12.5px] leading-normal text-neutral-500">
              Los pacientes se cargan sin acceso a la app y no reciben ningún aviso. Cuando los invites, entran con su DNI y «Olvidé mi contraseña». Si una
              persona ya estaba en la plataforma por otro consultorio, no se le modifica nada. Podés deshacer la importación durante 7 días.
            </p>
            <div className="flex flex-wrap justify-between gap-2.5">
              <button type="button" className={`${BTN} ${BIG}`} onClick={reset}>
                Volver
              </button>
              <button type="button" className={`${BTN_DARK} ${BIG}`} onClick={() => void apply()}>
                Importar {fmtNum(preview.willAdd)} pacientes →
              </button>
            </div>
          </Section>
        </>
      )}

      {phase === "importando" && preview && (
        <Section title="Importando" description="Esto puede tardar un minuto. Es todo o nada: si algo falla, no se guarda nada.">
          <div>
            <Stage state="done" title="Archivo revisado" detail={`${fmtNum(preview.willAdd)} pacientes para sumar`} />
            <Stage state="now" title="Guardando los pacientes" detail="Nuevos y los que ya estaban en la plataforma" />
            <Stage state="todo" title="Cerrando la importación" />
          </div>
          <ProgressBar label="Importando pacientes" />
          <p className="text-[12.5px] leading-normal text-neutral-500">No cierres esta pestaña hasta que termine. No se modifica ningún turno ni consulta.</p>
        </Section>
      )}

      {phase === "listo" && result && (
        <Section title="Importación lista" description="Ya podés buscar a estos pacientes en Pacientes.">
          <p className="text-[14px] font-medium">Se importó correctamente.</p>
          <div className="grid gap-2 sm:grid-cols-3">
            <Stat n={result.added} label="pacientes sumados" strong />
            <Stat n={result.alreadyHere} label="ya estaban" />
            <Stat n={result.skipped} label="quedaron afuera" />
          </div>
          {result.skipped > 0 && (
            <Problem
              title={`${fmtNum(result.skipped)} filas no se pudieron importar`}
              tip="No las guardamos para no cargar datos incorrectos. Descargá la lista, corregila y subila de nuevo: solo se agregan las que falten."
              actions={
                <>
                  <button type="button" className={`${BTN_DARK} ${BIG}`} onClick={() => downloadSkipped(result.skippedRows)}>
                    Descargar filas con error (CSV)
                  </button>
                  <button type="button" className={`${BTN} ${BIG}`} onClick={reset}>
                    Corregir y subir de nuevo
                  </button>
                </>
              }
            >
              <ul className="mt-1 flex flex-col gap-0.5">
                {groupReasons(result.skippedRows).map(([label, n]) => (
                  <li key={label}>
                    <span className="font-medium tabular-nums">{fmtNum(n)}</span> · {label}
                  </li>
                ))}
              </ul>
            </Problem>
          )}
          <div className="flex flex-wrap gap-2.5">
            {onGoPatients && (
              <button type="button" className={`${BTN_DARK} ${BIG}`} onClick={onGoPatients}>
                Ver pacientes →
              </button>
            )}
            <button type="button" className={`${BTN} ${BIG}`} onClick={reset}>
              Importar otro archivo
            </button>
            <button type="button" className={`${BTN} ${BIG}`} onClick={() => setConfirmUndo(batches.find((b) => b.id === result.batchId) ?? fakeBatch(result, file?.name ?? ""))}>
              Deshacer importación
            </button>
          </div>
          <p className="text-[12.5px] text-neutral-500">Podés deshacerla durante los próximos 7 días.</p>
        </Section>
      )}

      {phase === "deshecha" && undone && (
        <Section title="Importación deshecha" description="Volvimos a como estaba todo antes.">
          <p className="text-[14px] font-medium">Se quitaron {fmtNum(undone.removed)} pacientes.</p>
          {undone.kept > 0 && (
            <p className="text-[13px] text-neutral-400">{fmtNum(undone.kept)} se mantienen porque ya tienen turnos o consultas.</p>
          )}
          <div className="flex gap-2.5">
            <button type="button" className={`${BTN_DARK} ${BIG}`} onClick={reset}>
              Importar otro archivo
            </button>
            {onGoPatients && (
              <button type="button" className={`${BTN} ${BIG}`} onClick={onGoPatients}>
                Ver pacientes
              </button>
            )}
          </div>
        </Section>
      )}

      {phase === "problema" && fail && (
        <Section title={fail.at === 0 ? "Qué querés traer" : "Importación"} description={fail.at === 0 ? "Primero cargá los pacientes. Después, sus historias desde cada ficha." : "Algo no salió como esperábamos."}>
          <FailView
            fail={fail}
            file={file}
            preview={preview}
            retry={retry}
            onRetryApply={() => void apply()}
            onGoPatients={onGoPatients}
            onReset={reset}
          />
        </Section>
      )}

      {undoError && (
        <p role="alert" className="text-[12.5px] text-neutral-200">
          {undoError}
        </p>
      )}

      {batches.length > 0 && (
        <Section title="Importaciones anteriores" description="Si algo salió mal, se puede deshacer entera durante 7 días.">
          <div>
            {batches.map((b) => {
              const canUndo = b.canUndo;
              return (
                <Row key={b.id}>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{b.filename || "Archivo CSV"}</p>
                    <p className="text-[12.5px] text-neutral-500">
                      {fmtDateTime(b.createdAt)} · {b.createdByName} · {fmtNum(b.summary.agregados ?? 0)} pacientes
                      {b.undoneAt ? " · deshecha" : canUndo ? "" : " · ya no se puede deshacer"}
                    </p>
                  </div>
                  {canUndo && (
                    <button type="button" className={`${BTN} ${BIG}`} disabled={undoBusy} onClick={() => setConfirmUndo(b)}>
                      Deshacer
                    </button>
                  )}
                </Row>
              );
            })}
          </div>
        </Section>
      )}

      {confirmUndo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-labelledby="undo-title">
          <div className="flex w-full max-w-[460px] flex-col gap-3.5 rounded-xl border border-neutral-800 bg-surface p-6 light:rounded-[20px] light:border-transparent light:bg-white">
            <h3 id="undo-title" className="font-display text-[18px]">
              ¿Deshacer la importación?
            </h3>
            <p className="text-[13.5px] leading-normal text-neutral-300">
              Se van a quitar los pacientes nuevos que trajo <b>{confirmUndo.filename || "este archivo"}</b>. Los que ya estaban en la plataforma solo se desvinculan de este consultorio.
            </p>
            <p className="text-[13.5px] leading-normal text-neutral-300">Los pacientes que ya tienen turnos o consultas no se quitan.</p>
            <div className="flex flex-wrap justify-end gap-2.5">
              <button type="button" className={`${BTN} ${BIG}`} disabled={undoBusy} onClick={() => setConfirmUndo(null)}>
                Cancelar
              </button>
              <button type="button" className={`${BTN_DARK} ${BIG}`} disabled={undoBusy} onClick={() => void undo(confirmUndo)}>
                {undoBusy ? "Deshaciendo…" : "Sí, deshacer"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

const fakeBatch = (r: Applied, filename: string): Batch => ({
  id: r.batchId,
  filename,
  createdAt: new Date().toISOString(),
  createdByName: "",
  summary: { agregados: r.added },
  undoneAt: null,
  canUndo: true,
});

function groupReasons(rows: SkippedRow[]): [string, number][] {
  const m = new Map<string, number>();
  for (const r of rows) m.set(r.label, (m.get(r.label) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

function FileLine({ name, meta }: { name: string; meta: string }) {
  return (
    <div className="flex items-center gap-3">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-neutral-800 light:rounded-full light:border-transparent light:bg-surface">
        <FileTextIcon size={18} aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px]">{name}</span>
        <span className="block text-[12.5px] text-neutral-500">{meta}</span>
      </span>
    </div>
  );
}

function Stat({ n, label, strong }: { n: number; label: string; strong?: boolean }) {
  return (
    <div className="rounded-lg border border-neutral-800 px-3 py-2.5 light:rounded-[14px] light:border-transparent light:bg-surface">
      <div className={`font-display text-[22px] ${strong ? "font-medium" : ""}`}>{fmtNum(n)}</div>
      <div className="text-[12.5px] text-neutral-500">{label}</div>
    </div>
  );
}

/** La pantalla de cada problema: qué pasó, por qué, y qué hacer. */
function FailView({
  fail,
  file,
  preview,
  retry,
  onRetryApply,
  onGoPatients,
  onReset,
}: {
  fail: Fail;
  file: { name: string; size: number } | null;
  preview: Preview | null;
  retry: React.ReactNode;
  onRetryApply: () => void;
  onGoPatients?: () => void;
  onReset: () => void;
}) {
  const name = <b className="break-all">{file?.name ?? "El archivo"}</b>;
  const reload = (
    <button type="button" className={`${BTN_DARK} ${BIG}`} onClick={() => window.location.reload()}>
      Ingresar de nuevo
    </button>
  );
  switch (fail.kind) {
    case "formato":
      return (
        <Problem title="Ese tipo de archivo no se puede importar" tip="Si tenés la lista en Excel, guardala como «CSV UTF-8» y volvé a subirla." actions={retry}>
          {name} no es un CSV. Para pacientes aceptamos archivos CSV.
        </Problem>
      );
    case "tamano":
      return (
        <Problem title="El archivo es demasiado grande" tip="Probá exportarlo en partes, por ejemplo por año de alta o por letra inicial, y subí cada parte." actions={retry}>
          {name} pesa {file ? fmtBytes(file.size) : "mucho"} y el máximo es 8 MB.
        </Problem>
      );
    case "vacio":
      return (
        <Problem title="No encontramos pacientes en este archivo" tip="Revisá que hayas exportado con el filtro «todos los pacientes»." actions={retry}>
          {fail.detail ?? <>{name} no tiene ninguna fila con datos.</>}
        </Problem>
      );
    case "ilegible":
      return (
        <Problem
          title="No pudimos leer el archivo"
          tip="Exportalo de nuevo desde tu sistema anterior. Si es de Excel, guardalo como «CSV UTF-8»."
          actions={retry}
        >
          {name} está dañado o guardado con un formato de texto que no reconocemos: los acentos se verían como símbolos raros.
        </Problem>
      );
    case "columnas":
      return (
        <Problem title="No pudimos reconocer las columnas" tip="Revisá que el archivo tenga una fila de títulos con Apellido, Nombres y Número de documento." actions={retry}>
          {fail.detail}
        </Problem>
      );
    case "demasiadas":
      return (
        <Problem title="El archivo tiene demasiadas filas" tip="Partilo en dos archivos y subí cada uno por separado." actions={retry}>
          {fail.detail}
        </Problem>
      );
    case "subida":
      return (
        <Problem
          kind="offline"
          title="Se cortó la subida"
          tip="Revisá tu internet y volvé a elegir el archivo. No se guardó nada todavía."
          actions={retry}
        >
          Perdimos la conexión mientras subíamos {name}.
        </Problem>
      );
    case "sesion":
      return (
        <Problem kind="lock" title="Tu sesión venció" tip="Ingresá de nuevo con tu contraseña y volvé a elegir el archivo." actions={reload}>
          Por seguridad cerramos la sesión después de un rato sin actividad.
        </Problem>
      );
    case "permiso":
      return (
        <Problem
          kind="lock"
          title="Solo los administradores pueden importar datos"
          tip="Pedile a una persona administradora del consultorio que lo haga, o que te dé el permiso desde Equipo."
          actions={
            onGoPatients && (
              <button type="button" className={`${BTN_DARK} ${BIG}`} onClick={onGoPatients}>
                Ir a Pacientes
              </button>
            )
          }
        >
          Tu usuario no tiene ese permiso. Importar cambia muchos pacientes de una vez, por eso lo limitamos.
        </Problem>
      );
    case "en_curso":
      return (
        <Problem
          title="Ya hay una importación en curso"
          tip="Así evitamos que se mezclen y queden pacientes duplicados. Mirá «Importaciones anteriores» más abajo para ver si ya terminó."
          actions={
            <button type="button" className={`${BTN_DARK} ${BIG}`} onClick={onReset}>
              Entendido
            </button>
          }
        >
          Alguien de tu consultorio está importando pacientes ahora mismo. Hasta que termine no se puede empezar otra.
        </Problem>
      );
    case "todo_existe":
      return (
        <Problem
          title="Todos estos pacientes ya están en Klavdia"
          tip="No se modificó nada. Podés subir otro archivo con pacientes nuevos."
          actions={
            <>
              {retry}
              {onGoPatients && (
                <button type="button" className={`${BTN} ${BIG}`} onClick={onGoPatients}>
                  Ver pacientes
                </button>
              )}
            </>
          }
        >
          {preview ? (
            <>
              Las {fmtNum(preview.alreadyHere)} personas de {name} que se pueden importar ya son pacientes de este consultorio. No hay nada nuevo para agregar.
            </>
          ) : (
            <>No hay pacientes nuevos para importar.</>
          )}
        </Problem>
      );
    case "incierto":
      return (
        <Problem
          kind="offline"
          title="Se cortó la conexión mientras importábamos"
          tip="Antes de reintentar, mirá «Importaciones anteriores» más abajo: si ya figura, se guardó y no hace falta repetirla."
          actions={
            <>
              <button type="button" className={`${BTN_DARK} ${BIG}`} onClick={onRetryApply}>
                Reintentar
              </button>
              <button type="button" className={`${BTN} ${BIG}`} onClick={onReset}>
                Empezar de nuevo
              </button>
            </>
          }
        >
          No sabemos si la importación llegó a guardarse. Es todo o nada: no puede haber quedado a la mitad.
        </Problem>
      );
    default:
      return (
        <Problem
          title="No se pudo importar"
          tip="Probá de nuevo en un rato. Si sigue fallando, escribinos."
          actions={
            <>
              <button type="button" className={`${BTN_DARK} ${BIG}`} onClick={fail.at === 1 ? onRetryApply : onReset}>
                Reintentar
              </button>
              <button type="button" className={`${BTN} ${BIG}`} onClick={onReset}>
                Empezar de nuevo
              </button>
            </>
          }
        >
          Hubo un problema de nuestro lado. <b>No se importó nada</b>: tus pacientes actuales están como estaban.
          {fail.detail ? <span className="mt-1 block text-neutral-500">{fail.detail}</span> : null}
        </Problem>
      );
  }
}
