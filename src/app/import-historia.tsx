"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FilePdfIcon, UploadSimpleIcon } from "@phosphor-icons/react";
import { fmtBytes, Problem, ProgressBar, Stage, xhrSend } from "./import-ui";
import { BTN, BTN_DARK, fmtDateTime } from "./system-shared";

/*
 * Historia clínica que viene de otro sistema (PDF), ligada a UN paciente: se sube desde su ficha, nunca en bloque,
 * para que no pueda quedar en la persona equivocada. Cada documento queda marcado «Importada», aparte de las
 * consultas firmadas, y no se reescribe ni se resume. Pasos: preparar → subir directo al bucket → verificar.
 */

const MAX_BYTES = 50 * 1024 * 1024; // igual que MAX_DOC_BYTES del servidor
const BIG = "h-9! px-4! text-[13px]!";

interface Doc {
  id: string;
  filename: string;
  sizeBytes: number;
  period: string;
  source: string;
  createdAt: string;
  removable: boolean;
}
interface Api {
  ok?: boolean;
  error?: string;
  code?: string;
  doc?: Doc;
  upload?: string;
  url?: string;
  existing?: { filename: string; createdAt: string };
}

type Phase = "idle" | "elegir" | "subiendo" | "verificando" | "listo" | "problema";
type FailKind = "formato" | "tamano" | "protegido" | "ilegible" | "duplicado" | "subida" | "sesion" | "permiso" | "falla";
interface Fail {
  kind: FailKind;
  detail?: string;
  existing?: { filename: string; createdAt: string };
}

export function ImportedHistoria({
  patientId,
  patientName,
  patientDni,
  onOpenChange,
}: {
  patientId: string;
  patientName: string;
  patientDni: string;
  /** Avisa si el panel de importar está abierto (la ficha esconde el resto de la historia mientras tanto). */
  onOpenChange?: (open: boolean) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [listError, setListError] = useState("");
  const [phase, setPhase] = useState<Phase>("idle");
  const [fail, setFail] = useState<Fail | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [period, setPeriod] = useState("");
  const [source, setSource] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [pct, setPct] = useState(0);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [busyDoc, setBusyDoc] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/patients/${patientId}/documents`, { cache: "no-store" });
      const d = (await r.json()) as Api & { docs?: Doc[] };
      if (r.ok && d.docs) {
        setDocs(d.docs);
        setListError("");
      } else if (r.status === 403) setDocs([]);
      else setListError(d.error ?? "No se pudieron cargar las historias importadas.");
    } catch {
      setListError("No se pudo conectar para cargar las historias importadas.");
    }
  }, [patientId]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const open = phase !== "idle";
  useEffect(() => {
    onOpenChange?.(open);
  }, [open, onOpenChange]);

  const reset = () => {
    setPhase("idle");
    setFail(null);
    setFile(null);
    setPeriod("");
    setSource("");
    setConfirmed(false);
    setPct(0);
    setPendingId(null);
    if (fileRef.current) fileRef.current.value = "";
  };
  const problem = (f: Fail) => {
    setFail(f);
    setPhase("problema");
  };
  const discard = (id: string | null) => {
    if (id) void fetch(`/api/patients/${patientId}/documents/${id}`, { method: "DELETE" }).catch(() => {});
  };

  function choose(f: File | undefined) {
    if (!f) return;
    if (!/\.pdf$/i.test(f.name) && f.type !== "application/pdf") {
      setFile(f);
      return problem({ kind: "formato" });
    }
    if (f.size > MAX_BYTES) {
      setFile(f);
      return problem({ kind: "tamano" });
    }
    setFile(f);
    setPhase("elegir");
  }

  /** Errores del servidor → el problema que corresponde. */
  function fromApi(status: number, body: Api | null): Fail {
    if (status === 401) return { kind: "sesion" };
    if (status === 403 || body?.code === "permiso") return { kind: "permiso", detail: body?.error };
    if (body?.code === "formato") return { kind: "formato" };
    if (body?.code === "tamano" || status === 413) return { kind: "tamano" };
    if (body?.code === "protegido") return { kind: "protegido" };
    if (body?.code === "ilegible") return { kind: "ilegible" };
    if (body?.code === "duplicado") return { kind: "duplicado", existing: body.existing };
    return { kind: "falla", detail: body?.error };
  }

  async function start() {
    if (!file || !confirmed) return;
    setPct(0);
    setPhase("subiendo");
    // 1) Preparar: el servidor registra el documento y da una URL firmada.
    const prep = await xhrSend<Api>("POST", `/api/patients/${patientId}/documents`, JSON.stringify({ filename: file.name, size: file.size, period, source }), {
      contentType: "application/json",
    });
    if (!prep.json?.ok || !prep.json.doc || !prep.json.upload) {
      return problem(prep.status === 0 ? { kind: "subida" } : fromApi(prep.status, prep.json));
    }
    const id = prep.json.doc.id;
    setPendingId(id);
    // 2) Subir el PDF directo al almacenamiento privado.
    const up = await xhrSend<Api>("PUT", prep.json.upload, file, { contentType: "application/pdf", onProgress: setPct });
    if (up.status === 0) {
      discard(id);
      return problem({ kind: "subida" });
    }
    if (up.status < 200 || up.status >= 300) {
      discard(id);
      return problem({ kind: "falla" });
    }
    await verify(id, false);
  }

  /** 3) Verificar: PDF de verdad, sin contraseña, tamaño y huella (para no repetir el mismo archivo). */
  async function verify(id: string, force: boolean) {
    setPhase("verificando");
    let status = 0;
    let body: Api | null = null;
    try {
      const r = await fetch(`/api/patients/${patientId}/documents/${id}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ force }),
      });
      status = r.status;
      body = await r.json().catch(() => null);
    } catch {
      /* sin respuesta */
    }
    if (body?.ok) {
      setPhase("listo");
      setPendingId(null);
      void load();
      return;
    }
    const f = fromApi(status, body);
    if (f.kind !== "duplicado") discard(id); // si es duplicado se queda subido por si elige «Importar igual»
    problem(f.kind === "falla" && status === 0 ? { kind: "subida" } : f);
  }

  async function openDoc(d: Doc) {
    setBusyDoc(d.id);
    try {
      const r = await fetch(`/api/patients/${patientId}/documents/${d.id}`, { cache: "no-store" });
      const j = (await r.json()) as Api;
      if (j.url) window.open(j.url, "_blank", "noopener");
      else setListError(j.error ?? "No se pudo abrir el archivo.");
    } catch {
      setListError("No se pudo abrir el archivo.");
    }
    setBusyDoc(null);
  }

  async function removeDoc(d: Doc) {
    if (!window.confirm(`¿Quitar «${d.filename}» de la ficha de ${patientName}? Lo podés volver a importar.`)) return;
    setBusyDoc(d.id);
    try {
      const r = await fetch(`/api/patients/${patientId}/documents/${d.id}`, { method: "DELETE" });
      const j = (await r.json()) as Api;
      if (!r.ok) setListError(j.error ?? "No se pudo quitar.");
      else await load();
    } catch {
      setListError("No se pudo conectar. Probá de nuevo.");
    }
    setBusyDoc(null);
  }

  const retry = (
    <button type="button" className={`${BTN_DARK} ${BIG}`} onClick={reset}>
      Elegir otro archivo
    </button>
  );
  const name = <b className="break-all">{file?.name ?? "El archivo"}</b>;

  return (
    <div className="flex max-w-[820px] flex-col gap-3">
      {phase === "idle" && (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <p className="text-[11px] uppercase tracking-[.08em] text-neutral-500">
              {docs?.length ? `${docs.length} ${docs.length === 1 ? "historia importada" : "historias importadas"}` : "Historia de otro sistema"}
            </p>
            <label className={`${BTN} ${BIG} inline-flex cursor-pointer items-center gap-1.5`}>
              <UploadSimpleIcon size={14} aria-hidden />
              Importar historia
              <input ref={fileRef} type="file" accept=".pdf,application/pdf" aria-label="Importar historia clínica (PDF)" className="sr-only" onChange={(e) => choose(e.target.files?.[0])} />
            </label>
          </div>
          {listError && (
            <p role="alert" className="text-[12.5px] text-neutral-200">
              {listError}
            </p>
          )}
          {docs?.map((d) => (
            <article key={d.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-neutral-800 bg-surface px-4 py-3 light:rounded-[14px] light:border-transparent">
              <FilePdfIcon size={22} aria-hidden className="shrink-0 text-neutral-400" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px]">{d.filename}</p>
                <p className="text-[12.5px] text-neutral-500">
                  {[d.period, d.source, `importada el ${fmtDateTime(d.createdAt)}`, fmtBytes(d.sizeBytes)].filter(Boolean).join(" · ")}
                </p>
              </div>
              <span className="rounded-full border border-neutral-700 px-2.5 py-0.5 text-[11.5px] text-neutral-400">Importada</span>
              <button type="button" className={`${BTN} h-7 text-[12px]`} disabled={busyDoc === d.id} onClick={() => void openDoc(d)}>
                Abrir
              </button>
              {d.removable && (
                <button type="button" className={`${BTN} h-7 text-[12px]`} disabled={busyDoc === d.id} onClick={() => void removeDoc(d)}>
                  Quitar
                </button>
              )}
            </article>
          ))}
        </>
      )}

      {phase !== "idle" && (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <p className="text-[11px] uppercase tracking-[.08em] text-neutral-500">Importar historia clínica de {patientName}</p>
            {phase !== "subiendo" && phase !== "verificando" && (
              <button type="button" className="text-[12.5px] text-neutral-400 hover:text-fg" onClick={reset}>
                ← Volver a la historia
              </button>
            )}
          </div>
          <div className="flex flex-col gap-4 rounded-xl border border-neutral-800 bg-surface p-5 light:rounded-[14px] light:border-transparent">
            {phase === "elegir" && file && (
              <>
                <div className="flex items-center gap-3">
                  <FilePdfIcon size={26} aria-hidden className="shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px]">{file.name}</span>
                    <span className="block text-[12.5px] text-neutral-500">{fmtBytes(file.size)} · PDF · listo para importar</span>
                  </span>
                  <button type="button" className={`${BTN} h-8`} onClick={reset}>
                    Quitar
                  </button>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[12px] text-neutral-500">Período que cubre</span>
                    <input value={period} onChange={(e) => setPeriod(e.target.value)} maxLength={80} placeholder="Ej.: 2019 a 2024" className={INPUT} />
                  </label>
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[12px] text-neutral-500">De dónde viene</span>
                    <input value={source} onChange={(e) => setSource(e.target.value)} maxLength={120} placeholder="Ej.: Sistema anterior del consultorio" className={INPUT} />
                  </label>
                </div>
                <label className="flex items-start gap-2.5 text-[13.5px] leading-normal">
                  <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-[3px] h-[18px] w-[18px] shrink-0 accent-[var(--cl-fg)]" />
                  <span>
                    Confirmo que este documento es de <b>{patientName}</b>
                    {patientDni ? <> (DNI {patientDni})</> : null}. Si es de otra persona, se mezclarían historias.
                  </span>
                </label>
                <p className="rounded-lg border border-neutral-800 px-3.5 py-3 text-[13px] leading-normal text-neutral-300 light:rounded-[14px] light:border-transparent light:bg-bg">
                  Queda guardado en su Historia clínica como documento «Importada», aparte de las consultas firmadas. No se reescribe ni se resume. Solo lo ves vos, y lo podés quitar durante 7 días.
                </p>
                <div className="flex flex-wrap justify-end gap-2.5">
                  <button type="button" className={`${BTN} ${BIG}`} onClick={reset}>
                    Cancelar
                  </button>
                  <button type="button" className={`${BTN_DARK} ${BIG}`} disabled={!confirmed} onClick={() => void start()}>
                    Importar a su ficha →
                  </button>
                </div>
              </>
            )}

            {phase === "subiendo" && file && (
              <>
                <div className="flex items-center gap-3">
                  <FilePdfIcon size={26} aria-hidden className="shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px]">{file.name}</span>
                    <span className="block text-[12.5px] text-neutral-500">{fmtBytes(file.size)} · PDF</span>
                  </span>
                </div>
                <ProgressBar pct={pct} label="Progreso de la subida" />
                <p className="text-[12.5px] text-neutral-500">Subiendo… {Math.round(pct)} %. El archivo viaja cifrado: no cierres esta pestaña.</p>
              </>
            )}

            {phase === "verificando" && (
              <>
                <div>
                  <Stage state="done" title="Archivo recibido" detail={file ? `${file.name} · ${fmtBytes(file.size)}` : undefined} />
                  <Stage state="now" title="Comprobando el documento" detail="Que sea un PDF que se pueda abrir y que no esté ya cargado" />
                  <Stage state="todo" title={`Guardando en la ficha de ${patientName}`} />
                </div>
                <ProgressBar label="Comprobando el documento" />
              </>
            )}

            {phase === "listo" && (
              <>
                <p className="text-[14px] font-medium">Historia importada.</p>
                <p className="text-[13px] text-neutral-400">
                  Ya está en la ficha de {patientName}. Podés quitarla durante los próximos 7 días.
                </p>
                <div className="flex flex-wrap gap-2.5">
                  <button type="button" className={`${BTN_DARK} ${BIG}`} onClick={reset}>
                    Ver la historia →
                  </button>
                </div>
              </>
            )}

            {phase === "problema" && fail && (
              <FailView fail={fail} name={name} file={file} retry={retry} patientName={patientName} reset={reset} onForce={() => pendingId && void verify(pendingId, true)} onDiscard={() => { discard(pendingId); reset(); }} onRetryUpload={() => void start()} />
            )}
          </div>
        </>
      )}
    </div>
  );
}

const INPUT =
  "h-9 w-full rounded-md border border-neutral-800 bg-transparent px-3 text-[13.5px] text-fg placeholder:text-neutral-600 transition-colors focus:border-accent-700 focus:outline-none light:rounded-full light:border-transparent light:bg-bg light:px-3.5";

function FailView({
  fail,
  name,
  file,
  retry,
  patientName,
  reset,
  onForce,
  onDiscard,
  onRetryUpload,
}: {
  fail: Fail;
  name: React.ReactNode;
  file: File | null;
  retry: React.ReactNode;
  patientName: string;
  reset: () => void;
  onForce: () => void;
  onDiscard: () => void;
  onRetryUpload: () => void;
}) {
  switch (fail.kind) {
    case "formato":
      return (
        <Problem title="Ese tipo de archivo no se puede importar" tip="Guardalo como PDF desde Word (o desde tu sistema anterior) y volvé a subirlo." actions={retry}>
          {name} no es un PDF. Para historias aceptamos archivos PDF.
        </Problem>
      );
    case "tamano":
      return (
        <Problem title="El archivo es demasiado grande" tip="Probá comprimir el PDF o subirlo en dos partes, por período." actions={retry}>
          {name} pesa {file ? fmtBytes(file.size) : "más de 50 MB"} y el máximo es 50 MB.
        </Problem>
      );
    case "protegido":
      return (
        <Problem
          kind="lock"
          title="Este PDF está protegido con contraseña"
          tip="No podemos abrir archivos con clave. Quitale la contraseña en tu computadora (abrilo e imprimilo como PDF) y volvé a subirlo."
          actions={retry}
        >
          No podemos leer {name} sin quitarle la protección.
        </Problem>
      );
    case "ilegible":
      return (
        <Problem title="No pudimos abrir el archivo" tip="Abrilo en tu computadora para comprobar que se ve bien. Si no, volvé a exportarlo desde el sistema anterior." actions={retry}>
          {name} está dañado o incompleto. No se importó nada.
        </Problem>
      );
    case "duplicado":
      return (
        <Problem
          title="Este archivo ya está en la ficha"
          tip="Importarlo otra vez dejaría el documento repetido."
          actions={
            <>
              <button type="button" className={`${BTN_DARK} ${BIG}`} onClick={onDiscard}>
                No importar
              </button>
              <button type="button" className={`${BTN} ${BIG}`} onClick={onForce}>
                Importar igual
              </button>
            </>
          }
        >
          {fail.existing ? (
            <>
              <b className="break-all">{fail.existing.filename}</b> se importó el {fmtDateTime(fail.existing.createdAt)} y es idéntico.
            </>
          ) : (
            <>Ya hay un documento idéntico en la ficha de {patientName}.</>
          )}
        </Problem>
      );
    case "subida":
      return (
        <Problem
          kind="offline"
          title="Se cortó la subida"
          tip="Revisá tu internet y reintentá. No se guardó nada en la ficha."
          actions={
            <>
              <button type="button" className={`${BTN_DARK} ${BIG}`} onClick={onRetryUpload}>
                Reintentar
              </button>
              <button type="button" className={`${BTN} ${BIG}`} onClick={reset}>
                Cancelar
              </button>
            </>
          }
        >
          Perdimos la conexión mientras subíamos {name}.
        </Problem>
      );
    case "sesion":
      return (
        <Problem
          kind="lock"
          title="Tu sesión venció"
          tip="Ingresá de nuevo y volvé a elegir el archivo."
          actions={
            <button type="button" className={`${BTN_DARK} ${BIG}`} onClick={() => window.location.reload()}>
              Ingresar de nuevo
            </button>
          }
        >
          Por seguridad cerramos la sesión después de un rato sin actividad. La historia no se subió.
        </Problem>
      );
    case "permiso":
      return (
        <Problem
          kind="lock"
          title="No tenés permiso para agregar historias"
          tip="Pedile al profesional de este paciente que lo haga."
          actions={
            <button type="button" className={`${BTN_DARK} ${BIG}`} onClick={reset}>
              Volver a la historia
            </button>
          }
        >
          Las historias clínicas las agregan los profesionales. Tu usuario puede ver la ficha pero no sumarle documentos clínicos.
        </Problem>
      );
    default:
      return (
        <Problem
          title="No se pudo guardar la historia"
          tip="Probá de nuevo en un rato. Si sigue fallando, escribinos."
          actions={
            <>
              <button type="button" className={`${BTN_DARK} ${BIG}`} onClick={onRetryUpload}>
                Reintentar
              </button>
              <button type="button" className={`${BTN} ${BIG}`} onClick={reset}>
                Cancelar
              </button>
            </>
          }
        >
          Hubo un problema de nuestro lado y el documento no quedó en la ficha. <b>La historia de {patientName} sigue como estaba.</b>
          {fail.detail ? <span className="mt-1 block text-neutral-500">{fail.detail}</span> : null}
        </Problem>
      );
  }
}
