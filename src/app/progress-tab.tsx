"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ANGLES, ANGLE_LABEL, STAGES, STAGE_LABEL, type Angle, type Stage } from "@/lib/progress-labels";
import { alignFaces, cssTransform } from "@/lib/align";
import { faceOf } from "./face-landmarks";
import { GuidedCamera } from "./guided-camera";
import { prepareImages, putToBucket } from "./progress-client";
import { usePoll } from "./assistant/panels";
import { Segmented, Switch } from "./page-ui";
import { BTN, BTN_DARK, FIELD, localToday } from "./system-shared";
import { SECTION_TITLE } from "./ui";
import { errorText } from "@/lib/domain/messages";

/* Evolución con fotos (médico): seguimientos por tratamiento, antes/después, línea de tiempo y comparador. */

interface Photo {
  id: string;
  caseId?: string | null;
  treatment: string;
  area: string;
  angle: Angle;
  stage: Stage;
  takenOn: string;
  sessionOn: string;
  note: string;
  width: number;
  height: number;
  visibleToPatient: boolean;
}

interface Measurement {
  id: string;
  photoId: string;
  kind: string;
  label: string;
  valueMm: number;
}
interface Share {
  id: string;
  caseId: string | null;
  photoIds: string[];
  expiresAt: string;
  viewCount: number;
  url: string;
}
interface Assessment {
  id: string;
  caseId: string;
  on: string;
  value: "peor" | "igual" | "mejor";
  note: string;
}
const ASSESS_LABEL = { peor: "Peor", igual: "Igual", mejor: "Mejor" } as const;

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const fmt = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
const src = (id: string, size: "thumb" | "full" = "full") => `/api/progress/${id}${size === "thumb" ? "?size=thumb" : ""}`;

export function ProgressTab({ patientId, patientName }: { patientId: string; patientName: string }) {
  const [data, load] = usePoll<{ ok: boolean; photos?: Photo[]; hasConsent?: boolean; measurements?: Measurement[]; assessments?: Assessment[]; shares?: Share[]; error?: string }>(`/api/patients/${patientId}/progress`, 600_000);
  const photos = useMemo(() => (data?.ok ? (data.photos ?? []) : null), [data]);
  const [error, setError] = useState("");
  const [treatment, setTreatment] = useState<string | null>(null);
  const [a, setA] = useState<string | null>(null);
  const [b, setB] = useState<string | null>(null);
  const [comparing, setComparing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [measuring, setMeasuring] = useState<Photo | null>(null);
  const [sharing, setSharing] = useState(false);

  const measurements = useMemo(() => data?.measurements ?? [], [data]);
  const assessments = useMemo(() => data?.assessments ?? [], [data]);
  const shares = useMemo(() => data?.shares ?? [], [data]);

  const groups = useMemo(() => {
    const m = new Map<string, Photo[]>();
    for (const p of photos ?? []) m.set(p.treatment, [...(m.get(p.treatment) ?? []), p]);
    return [...m.entries()].map(([name, list]) => ({ name, list: list.sort((x, y) => x.takenOn.localeCompare(y.takenOn)) }));
  }, [photos]);

  const current = groups.find((g) => g.name === treatment) ?? groups[0] ?? null;
  const list = useMemo(() => current?.list ?? [], [current]);
  // Por defecto: la primera foto contra la última.
  const pa = list.find((p) => p.id === a) ?? list[0];
  const pb = list.find((p) => p.id === b) ?? list[list.length - 1];

  function pick(id: string) {
    // Primer toque: A. Segundo: B. Después alterna el más viejo.
    if (!pa || !pb || id === pa.id || id === pb.id) return;
    const ia = list.findIndex((p) => p.id === pa.id);
    const ib = list.findIndex((p) => p.id === pb.id);
    setA(pa.id);
    setB(pb.id);
    if (ib > ia) setB(id);
    else setA(id);
  }

  async function patch(id: string, body: Record<string, unknown>) {
    const r = await fetch(`/api/progress/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (!r.ok) return setError((await r.json()).error ?? "No se pudo guardar.");
    load();
  }
  async function removeMeasurement(id: string) {
    const r = await fetch(`/api/progress/measurements/${id}`, { method: "DELETE" });
    if (!r.ok) return setError((await r.json()).error ?? "No se pudo borrar la medida.");
    load();
  }
  async function remove(id: string) {
    if (!window.confirm("¿Borrar esta foto? No se puede deshacer.")) return;
    const r = await fetch(`/api/progress/${id}`, { method: "DELETE" });
    if (!r.ok) return setError((await r.json()).error ?? "No se pudo borrar.");
    load();
  }

  if (data && !data.ok) return <p className="text-[13px] text-muted">{data.error ?? "No se pudieron cargar las fotos."}</p>;
  if (!photos) return <p className="text-[13px] text-muted">Cargando fotos…</p>;

  if (photos.length === 0 && !adding) {
    return (
      <div className="mx-auto flex max-w-[520px] flex-col items-center gap-3.5 py-14 text-center">
        <span className="flex h-[72px] w-[72px] items-center justify-center rounded-full border border-neutral-800 text-neutral-400">
          <CamIcon size={26} />
        </span>
        <h3 className="font-display text-[20px]">Todavía no hay fotos de {patientName.split(" ")[0]}</h3>
        <p className="text-[14px] leading-[1.55] text-neutral-400">
          Sacá una foto antes de empezar el tratamiento y Clavdia te ayuda a repetir el mismo encuadre en cada control, para que el antes y el después se puedan comparar de verdad.
        </p>
        <button className={`${BTN_DARK} h-10 px-4! text-[13px]!`} onClick={() => setAdding(true)}>
          Sacar la primera foto
        </button>
        <p className="text-[12px] leading-[1.5] text-neutral-500">
          Antes de la primera foto te pedimos confirmar que {patientName.split(" ")[0]} aceptó que se le saquen fotos. Queda registrado en su historia.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-start gap-8">
      <aside className="flex w-full flex-col gap-2 md:w-[260px] md:shrink-0">
        <div className="flex items-center justify-between">
          <span className={SECTION_TITLE}>Seguimientos · {groups.length}</span>
          <button className={BTN} onClick={() => setAdding(true)}>
            + Foto
          </button>
        </div>
        {groups.map((g) => {
          const last = g.list[g.list.length - 1];
          const on = g.name === current?.name;
          return (
            <button
              key={g.name}
              onClick={() => {
                setTreatment(g.name);
                setA(null);
                setB(null);
                setComparing(false);
              }}
              aria-pressed={on}
              className={`grid grid-cols-[56px_1fr] gap-3 rounded-lg p-2 text-left transition-colors ${on ? "bg-neutral-900" : "hover:bg-neutral-900/60"}`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={src(last.id, "thumb")} alt="" className="h-14 w-14 rounded-md object-cover" />
              <span className="flex min-w-0 flex-col justify-center gap-0.5">
                <span className="truncate text-[14px] font-medium">{g.name}</span>
                <span className="text-[12px] text-neutral-500">
                  {last.area || "Sin zona"} · {g.list.length} {g.list.length === 1 ? "foto" : "fotos"}
                </span>
                <span className="text-[11.5px] text-neutral-500">Última: {fmt(last.takenOn)}</span>
              </span>
            </button>
          );
        })}
        <p className="mt-1 text-[12px] leading-[1.5] text-neutral-500">Las fotos las ve solo el profesional que las sacó. El paciente las ve únicamente si las dejás visibles.</p>
      </aside>

      {current && (
        <div className="flex min-w-0 flex-1 basis-[520px] flex-col gap-5">
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-0 flex-1">
              <h3 className="font-display text-[20px]">{current.name}</h3>
              <p className="mt-1 text-[13px] text-neutral-500">
                Desde el {fmt(list[0].takenOn)} · {list.length} {list.length === 1 ? "foto" : "fotos"}
                {list.length > 1 && ` · ${daysBetween(list[0].takenOn, list[list.length - 1].takenOn)} días`}
              </p>
            </div>
            {list.length > 1 && (
              <button className={`${BTN} h-9 px-3.5! text-[13px]!`} onClick={() => setComparing((v) => !v)}>
                {comparing ? "Ver resumen" : "Comparar fotos"}
              </button>
            )}
            <button className={`${BTN} h-9 px-3.5! text-[13px]!`} onClick={() => setSharing(true)}>
              Compartir con el paciente
            </button>
            <button className={`${BTN_DARK} h-9 px-3.5! text-[13px]!`} onClick={() => setAdding(true)}>
              <CamIcon /> Agregar foto
            </button>
          </div>

          {error && (
            <p role="alert" className="text-[12.5px] text-neutral-400">
              {error}
            </p>
          )}

          {pa && pb && list.length > 1 ? (
            comparing ? (
              <Comparer a={pa} b={pb} />
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <Frame p={pa} label={`${STAGE_LABEL[pa.stage]} · ${fmt(pa.takenOn)}`} />
                <Frame p={pb} label={`${STAGE_LABEL[pb.stage]} · ${fmt(pb.takenOn)}`} />
              </div>
            )
          ) : (
            list[0] && <Frame p={list[0]} label={`${STAGE_LABEL[list[0].stage]} · ${fmt(list[0].takenOn)}`} wide />
          )}

          <section>
            <div className="mb-2 flex items-baseline justify-between">
              <h4 className={SECTION_TITLE}>Línea de tiempo</h4>
              {list.length > 1 && <span className="text-[12px] text-neutral-500">Tocá una foto para elegir A o B</span>}
            </div>
            <div className="flex gap-3 overflow-x-auto pb-1">
              {list.map((p) => (
                <button key={p.id} onClick={() => pick(p.id)} className="flex w-28 shrink-0 flex-col gap-1.5 text-left text-[12px]" aria-label={`Foto del ${fmt(p.takenOn)}`}>
                  <span className={`relative block aspect-[4/3] overflow-hidden rounded-md border-2 ${p.id === pa?.id || p.id === pb?.id ? "border-fg" : "border-transparent"}`}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={src(p.id, "thumb")} alt="" className="h-full w-full object-cover" />
                    {(p.id === pa?.id || p.id === pb?.id) && (
                      <span className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-fg text-[11px] font-medium text-bg">{p.id === pa?.id ? "A" : "B"}</span>
                    )}
                  </span>
                  <span className="font-medium">{fmt(p.takenOn)}</span>
                  <span className="-mt-1 text-neutral-500">
                    Día {daysBetween(list[0].takenOn, p.takenOn)} · {STAGE_LABEL[p.stage]}
                  </span>
                </button>
              ))}
            </div>
          </section>

          <section>
            <h4 className={`${SECTION_TITLE} mb-1`}>Registro</h4>
            {[...list].reverse().map((p) => (
              <div key={p.id} className="flex flex-wrap items-center gap-3 border-b border-neutral-800 py-2.5 text-[13.5px]">
                <span className="w-14 shrink-0 text-neutral-500 tabular-nums">{fmt(p.takenOn)}</span>
                <span className="min-w-0 flex-1">
                  {STAGE_LABEL[p.stage]} · {ANGLE_LABEL[p.angle]}
                  {p.area && <span className="text-neutral-500"> · {p.area}</span>}
                  {p.note && <span className="block text-[12px] text-neutral-500">{p.note}</span>}
                </span>
                <span className="flex items-center gap-2 text-[12px] text-neutral-500">
                  Visible al paciente
                  <Switch checked={p.visibleToPatient} label="Visible al paciente" onChange={(v) => patch(p.id, { visibleToPatient: v })} />
                </span>
                <button className={BTN} onClick={() => setMeasuring(p)}>
                  Medir
                </button>
                <button className={BTN} onClick={() => remove(p.id)}>
                  Borrar
                </button>
              </div>
            ))}
          </section>

          <ShareList shares={shares.filter((x) => x.photoIds.some((id) => list.some((p) => p.id === id)))} onChanged={load} onError={setError} />
          <MeasureSummary list={list} measurements={measurements} onRemove={removeMeasurement} />
          <AssessmentSection
            caseId={list[0].caseId ?? null}
            assessments={assessments.filter((x) => x.caseId === list[0].caseId)}
            onChanged={load}
            onError={setError}
          />
        </div>
      )}

      {sharing && (
        <ShareDialog
          patientId={patientId}
          caseId={list[0]?.caseId ?? null}
          list={list}
          preselected={[pa?.id, pb?.id].filter((x): x is string => !!x)}
          onClose={() => setSharing(false)}
          onCreated={load}
        />
      )}

      {measuring && (
        <MeasureDialog
          photo={measuring}
          onClose={() => setMeasuring(null)}
          onSaved={() => {
            setMeasuring(null);
            load();
          }}
        />
      )}

      {adding && (
        <AddPhoto
          patientId={patientId}
          treatments={groups.map((g) => g.name)}
          defaultTreatment={current?.name ?? ""}
          photos={photos}
          hasConsent={data?.hasConsent === true}
          onPoll={load}
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            load();
          }}
        />
      )}
    </div>
  );
}

/** Enlaces vigentes: cuántas veces se abrió cada uno, copiar y revocar. */
function ShareList({ shares, onChanged, onError }: { shares: Share[]; onChanged: () => void; onError: (m: string) => void }) {
  if (shares.length === 0) return null;
  async function revoke(id: string) {
    if (!window.confirm("¿Dejar de compartir? El enlace deja de abrir en el acto.")) return;
    const r = await fetch(`/api/progress/shares/${id}`, { method: "DELETE" });
    if (!r.ok) return onError((await r.json()).error ?? "No se pudo revocar.");
    onChanged();
  }
  return (
    <section>
      <h4 className={`${SECTION_TITLE} mb-1`}>Compartido con el paciente</h4>
      {shares.map((x) => (
        <div key={x.id} className="flex flex-wrap items-center gap-3 border-b border-neutral-800 py-2.5 text-[13.5px]">
          <span className="min-w-0 flex-1">
            {x.photoIds.length} {x.photoIds.length === 1 ? "foto" : "fotos"} · vence el {fmt(x.expiresAt.slice(0, 10))}
            <span className="block text-[12px] text-neutral-500">
              {x.viewCount === 0 ? "Todavía no lo abrió" : `Abierto ${x.viewCount} ${x.viewCount === 1 ? "vez" : "veces"}`}
            </span>
          </span>
          <button className={BTN} onClick={() => navigator.clipboard.writeText(x.url)}>
            Copiar enlace
          </button>
          <button className={BTN} onClick={() => revoke(x.id)}>
            Dejar de compartir
          </button>
        </div>
      ))}
    </section>
  );
}

/** Elegir qué fotos ve el paciente y por cuánto tiempo. Opt-in por foto; no se manda nada solo: se copia el enlace. */
function ShareDialog({
  patientId,
  caseId,
  list,
  preselected,
  onClose,
  onCreated,
}: {
  patientId: string;
  caseId: string | null;
  list: Photo[];
  preselected: string[];
  onClose: () => void;
  onCreated: () => void;
}) {
  const [picked, setPicked] = useState<string[]>(preselected);
  const [days, setDays] = useState(7);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [url, setUrl] = useState("");
  const [copied, setCopied] = useState(false);

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  async function create() {
    if (picked.length === 0) return setError("Elegí al menos una foto.");
    if (!consent) return setError("Confirmá que el paciente aceptó que se le compartan las fotos.");
    setBusy(true);
    setError("");
    try {
      const r = await fetch(`/api/patients/${patientId}/progress/shares`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ photoIds: picked, days, caseId, consent }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error ?? "No se pudo crear el enlace.");
      setUrl(d.share.url);
      onCreated();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label="Compartir con el paciente">
      <div className="flex max-h-[92vh] w-full max-w-[560px] flex-col gap-4 overflow-auto rounded-xl border border-neutral-800 bg-surface p-5 light:rounded-[20px] light:border-transparent light:bg-white">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h3 className="font-display text-[18px]">Compartir con el paciente</h3>
            <p className="mt-1 text-[13px] text-neutral-500">Ve solo las fotos que elijas, con marca de agua. No ve tus notas, medidas ni evaluación.</p>
          </div>
          <button className={BTN} onClick={onClose} aria-label="Cerrar">
            ✕
          </button>
        </div>

        {url ? (
          <div className="flex flex-col gap-3">
            <p className="text-[13.5px]">Enlace creado. Copialo y mandáselo al paciente (la app no lo envía sola).</p>
            <input className={FIELD} readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label="Enlace para el paciente" />
            <div className="flex justify-end gap-2">
              <button
                className={`${BTN_DARK} h-9 px-4! text-[13px]!`}
                onClick={async () => {
                  await navigator.clipboard.writeText(url);
                  setCopied(true);
                }}
              >
                {copied ? "Copiado ✓" : "Copiar enlace"}
              </button>
              <button className={`${BTN} h-9 px-3.5! text-[13px]!`} onClick={onClose}>
                Listo
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {list.map((p) => {
                const on = picked.includes(p.id);
                return (
                  <button key={p.id} type="button" onClick={() => toggle(p.id)} aria-pressed={on} className="flex flex-col gap-1 text-left text-[11.5px]">
                    <span className={`relative block aspect-[4/3] overflow-hidden rounded-md border-2 ${on ? "border-fg" : "border-transparent"}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={src(p.id, "thumb")} alt="" className="h-full w-full object-cover" />
                      {on && <span className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-fg text-[11px] text-bg">✓</span>}
                    </span>
                    <span className="text-neutral-400">
                      {fmt(p.takenOn)} · {STAGE_LABEL[p.stage]}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="text-[12px] text-neutral-500">El enlace dura</span>
              <Segmented
                label="Duración del enlace"
                value={String(days)}
                onChange={(v) => setDays(Number(v))}
                options={[
                  { value: "1", label: "1 día" },
                  { value: "7", label: "7 días" },
                  { value: "30", label: "30 días" },
                ]}
              />
            </div>
            <label className="flex items-start gap-2.5 text-[12.5px] leading-[1.5] text-neutral-400">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5" />
              El paciente aceptó que se le compartan estas fotos. Cada vez que se abra el enlace queda registrado.
            </label>
            {error && (
              <p role="alert" className="text-[12.5px] text-neutral-300">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button className={`${BTN} h-9 px-3.5! text-[13px]!`} onClick={onClose} disabled={busy}>
                Cancelar
              </button>
              <button className={`${BTN_DARK} h-9 px-4! text-[13px]!`} onClick={create} disabled={busy}>
                {busy ? "Creando…" : "Crear enlace"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** Medidas del seguimiento, agrupadas por nombre: cómo cambió cada una entre la primera y la última. */
function MeasureSummary({ list, measurements, onRemove }: { list: Photo[]; measurements: Measurement[]; onRemove: (id: string) => void }) {
  const byPhoto = new Map(list.map((p) => [p.id, p]));
  const mine = measurements.filter((m) => byPhoto.has(m.photoId));
  if (mine.length === 0) return null;
  const groups = new Map<string, (Measurement & { on: string })[]>();
  for (const m of mine) {
    const key = m.label || "Sin nombre";
    groups.set(key, [...(groups.get(key) ?? []), { ...m, on: byPhoto.get(m.photoId)!.takenOn }]);
  }
  const mm = (v: number) => `${v.toLocaleString("es-AR", { maximumFractionDigits: 1 })} mm`;
  return (
    <section>
      <h4 className={`${SECTION_TITLE} mb-1`}>Medidas</h4>
      {[...groups.entries()].map(([label, ms]) => {
        const sorted = ms.sort((x, y) => x.on.localeCompare(y.on));
        const first = sorted[0];
        const last = sorted[sorted.length - 1];
        const diff = last.valueMm - first.valueMm;
        return (
          <div key={label} className="border-b border-neutral-800 py-2.5 text-[13.5px]">
            <div className="flex flex-wrap items-baseline gap-x-3">
              <span className="font-medium">{label}</span>
              {sorted.length > 1 && (
                <span className="text-[12.5px] text-neutral-400">
                  {mm(first.valueMm)} → {mm(last.valueMm)} ({diff > 0 ? "+" : diff < 0 ? "−" : ""}
                  {mm(Math.abs(diff))})
                </span>
              )}
            </div>
            <div className="mt-1 flex flex-wrap gap-2">
              {sorted.map((m) => (
                <span key={m.id} className="inline-flex items-center gap-1.5 rounded-full border border-neutral-800 px-2.5 py-1 text-[12px]">
                  {fmt(m.on)} · {mm(m.valueMm)}
                  <button className="text-neutral-500 hover:text-fg" onClick={() => window.confirm("¿Borrar esta medida?") && onRemove(m.id)} aria-label={`Borrar la medida del ${fmt(m.on)}`}>
                    ✕
                  </button>
                </span>
              ))}
            </div>
          </div>
        );
      })}
    </section>
  );
}

/** Evaluación del médico (peor / igual / mejor) por control. La elige el médico: la app no la sugiere. */
function AssessmentSection({
  caseId,
  assessments,
  onChanged,
  onError,
}: {
  caseId: string | null;
  assessments: Assessment[];
  onChanged: () => void;
  onError: (m: string) => void;
}) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  if (!caseId) return null;
  const today = localToday();
  const todays = assessments.find((a) => a.on === today);

  async function save(value: Assessment["value"]) {
    setBusy(true);
    const r = await fetch(`/api/progress-cases/${caseId}/assessment`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ value, on: today, note: note || todays?.note || "" }),
    });
    setBusy(false);
    if (!r.ok) return onError((await r.json()).error ?? "No se pudo guardar la evaluación.");
    setNote("");
    onChanged();
  }
  async function clear(on: string) {
    const r = await fetch(`/api/progress-cases/${caseId}/assessment?on=${on}`, { method: "DELETE" });
    if (!r.ok) return onError((await r.json()).error ?? "No se pudo borrar.");
    onChanged();
  }

  return (
    <section>
      <h4 className={`${SECTION_TITLE} mb-1`}>Tu evaluación</h4>
      <p className="mb-2 text-[12px] text-neutral-500">La elegís vos al comparar con el control anterior. Solo la ves vos: no se comparte con el paciente.</p>
      <div className="flex flex-wrap items-center gap-3">
        <Segmented
          label="Evaluación de hoy"
          value={todays?.value ?? ("" as Assessment["value"])}
          onChange={(v) => !busy && save(v)}
          options={(["peor", "igual", "mejor"] as const).map((v) => ({ value: v, label: ASSESS_LABEL[v] }))}
        />
        <input className={`${FIELD} min-w-48 flex-1`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="Nota (opcional)" aria-label="Nota de la evaluación" />
      </div>
      {assessments.length > 0 && (
        <ul className="mt-2">
          {[...assessments].reverse().map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-3 border-b border-neutral-800 py-2 text-[13.5px]">
              <span className="w-14 shrink-0 text-neutral-500 tabular-nums">{fmt(a.on)}</span>
              <span className="font-medium">{ASSESS_LABEL[a.value]}</span>
              <span className="min-w-0 flex-1 text-[12.5px] text-neutral-500">{a.note}</span>
              <button className={BTN} onClick={() => clear(a.on)}>
                Quitar
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

type Pt = { x: number; y: number };

/**
 * Medir sobre la foto: se saca con una regla o etiqueta de largo conocido. Se tocan los dos extremos de la
 * referencia (y se dice cuánto mide), y después los dos extremos de lo que se mide. Los mm los recalcula el servidor.
 */
function MeasureDialog({ photo, onClose, onSaved }: { photo: Photo; onClose: () => void; onSaved: () => void }) {
  const [pts, setPts] = useState<Pt[]>([]);
  const [refMm, setRefMm] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const W = photo.width || 4;
  const H = photo.height || 3;

  const ref = Number(refMm.replace(",", "."));
  const dist = (a: Pt, b: Pt) => Math.hypot((b.x - a.x) * W, (b.y - a.y) * H);
  const mm = pts.length === 4 && ref > 0 && dist(pts[0], pts[1]) > 0 ? (dist(pts[2], pts[3]) / dist(pts[0], pts[1])) * ref : null;
  const step = pts.length < 2 ? "Tocá los dos extremos de la regla (o etiqueta de largo conocido)." : pts.length < 4 ? "Ahora tocá los dos extremos de lo que querés medir." : "Listo. Podés rehacer las marcas.";

  function tap(e: React.PointerEvent) {
    if (pts.length >= 4 || !box.current) return;
    const r = box.current.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    const y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
    setPts((p) => [...p, { x, y }]);
  }

  async function save() {
    if (pts.length < 4) return setError("Faltan marcas.");
    if (!(ref > 0)) return setError("Indicá cuánto mide la regla en mm.");
    setBusy(true);
    setError("");
    try {
      const r = await fetch(`/api/progress/${photo.id}/measurements`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ label, points: { ref: { a: pts[0], b: pts[1] }, target: { a: pts[2], b: pts[3] }, refMm: ref } }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error ?? "No se pudo guardar la medida.");
      onSaved();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const line = (a: Pt, b: Pt, color: string) => <line x1={a.x * 100} y1={a.y * 100} x2={b.x * 100} y2={b.y * 100} stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" />;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label="Medir en la foto">
      <div className="flex max-h-[94vh] w-full max-w-[760px] flex-col gap-3 overflow-auto rounded-xl border border-neutral-800 bg-surface p-5 light:rounded-[20px] light:border-transparent light:bg-white">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h3 className="font-display text-[18px]">Medir · {fmt(photo.takenOn)}</h3>
            <p className="mt-1 text-[13px] text-neutral-500">{step}</p>
          </div>
          <button className={BTN} onClick={onClose} aria-label="Cerrar">
            ✕
          </button>
        </div>
        <div ref={box} onPointerDown={tap} className="relative mx-auto w-full cursor-crosshair touch-none select-none overflow-hidden rounded-lg bg-neutral-900" style={{ aspectRatio: `${W} / ${H}`, maxHeight: "60vh" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src(photo.id)} alt="Foto a medir" draggable={false} className="absolute inset-0 h-full w-full" />
          <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {pts.length >= 2 && line(pts[0], pts[1], "#f5c542")}
            {pts.length >= 4 && line(pts[2], pts[3], "#3ddc97")}
          </svg>
          {pts.map((p, i) => (
            <span
              key={i}
              className={`pointer-events-none absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white ${i < 2 ? "bg-[#f5c542]" : "bg-[#3ddc97]"}`}
              style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
            />
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-[12px] text-neutral-500">
            La regla mide (mm)
            <input className={`${FIELD} mt-1`} inputMode="decimal" value={refMm} onChange={(e) => setRefMm(e.target.value)} placeholder="10" />
          </label>
          <label className="text-[12px] text-neutral-500 sm:col-span-2">
            Qué medís
            <input className={`${FIELD} mt-1`} value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} placeholder="Lesión, arruga glabelar…" />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <p className="flex-1 text-[15px] font-medium tabular-nums" aria-live="polite">
            {mm !== null ? `${mm.toLocaleString("es-AR", { maximumFractionDigits: 1 })} mm` : "—"}
          </p>
          {error && (
            <p role="alert" className="text-[12.5px] text-neutral-300">
              {error}
            </p>
          )}
          <button className={BTN} onClick={() => setPts([])} disabled={busy || pts.length === 0}>
            Rehacer
          </button>
          <button className={`${BTN_DARK} h-9 px-4! text-[13px]!`} onClick={save} disabled={busy || mm === null}>
            {busy ? "Guardando…" : "Guardar medida"}
          </button>
        </div>
      </div>
    </div>
  );
}

function Frame({ p, label, wide, transform }: { p: Photo; label: string; wide?: boolean; transform?: string }) {
  return (
    <div className={`relative overflow-hidden rounded-lg bg-neutral-900 light:rounded-[14px] ${wide ? "max-w-[560px]" : ""}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src(p.id)} alt={`Foto del ${fmt(p.takenOn)}`} className="aspect-[4/3] w-full object-cover" style={transform ? { transform, transformOrigin: "0 0" } : undefined} />
      <span className="absolute left-2 top-2 rounded-full bg-black/70 px-2.5 py-1 text-[11.5px] text-white">{label}</span>
    </div>
  );
}

/** Comparador: deslizar, lado a lado o superponer. */
function Comparer({ a, b }: { a: Photo; b: Photo }) {
  const [mode, setMode] = useState<"slide" | "side" | "over">("slide");
  const [pos, setPos] = useState(50);
  const la = `${STAGE_LABEL[a.stage]} · ${fmt(a.takenOn)}`;
  const lb = `${STAGE_LABEL[b.stage]} · ${fmt(b.takenOn)}`;
  const [align, setAlign] = useState(false);
  const [aligned, setAligned] = useState<{ key: string; css: string | null; msg: string } | null>(null);
  const key = `${a.id}:${b.id}`;

  // Con "Alinear" prendido, busca la cara en las dos fotos (en este dispositivo) y lleva la A sobre la B.
  useEffect(() => {
    if (!align) return;
    let cancelled = false;
    Promise.all([faceOf(src(a.id)), faceOf(src(b.id))])
      .then(([fa, fb]) => {
        if (cancelled) return;
        if (!fa || !fb) return setAligned({ key, css: null, msg: "No se vio la cara en una de las dos fotos." });
        const r = alignFaces(fa.points, fa.aspect, fb.points, fb.aspect);
        setAligned(r ? { key, css: cssTransform(r.transform), msg: "Caras alineadas." } : { key, css: null, msg: "Las fotos son muy distintas para alinearlas." });
      })
      .catch(() => !cancelled && setAligned({ key, css: null, msg: "No se pudo alinear (¿falta el modelo de detección?)." }));
    return () => {
      cancelled = true;
    };
  }, [align, a.id, b.id, key]);

  const current = align && aligned?.key === key ? aligned : null;
  const transform = current?.css ?? undefined;
  const status = !align ? "" : current ? current.msg : "Buscando la cara…";
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented
          label="Modo de comparación"
          value={mode}
          onChange={setMode}
          options={[
            { value: "slide", label: "Deslizar" },
            { value: "side", label: "Lado a lado" },
            { value: "over", label: "Superponer" },
          ]}
        />
        <span className="flex items-center gap-2 text-[12.5px] text-neutral-500">
          Alinear caras
          <Switch checked={align} label="Alinear las caras automáticamente" onChange={setAlign} />
        </span>
        <span className="text-[12.5px] text-neutral-500" aria-live="polite">
          {status || `${daysBetween(a.takenOn, b.takenOn)} días entre las dos fotos`}
        </span>
      </div>
      {mode === "side" ? (
        <div className="grid grid-cols-2 gap-2.5">
          <Frame p={a} label={la} transform={transform} />
          <Frame p={b} label={lb} />
        </div>
      ) : (
        <div className="relative aspect-[4/3] w-full select-none overflow-hidden rounded-lg bg-neutral-900 light:rounded-[14px]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src(a.id)} alt={la} className="absolute inset-0 h-full w-full object-cover" style={transform ? { transform, transformOrigin: "0 0" } : undefined} />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={src(b.id)}
            alt={lb}
            className="absolute inset-0 h-full w-full object-cover"
            style={mode === "slide" ? { clipPath: `inset(0 0 0 ${pos}%)` } : { opacity: pos / 100 }}
          />
          {mode === "slide" && (
            <span className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow-[0_0_0_1px_rgba(0,0,0,.25)]" style={{ left: `${pos}%` }}>
              <span className="absolute left-1/2 top-1/2 flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white text-[13px] text-black">↔</span>
            </span>
          )}
          <span className="absolute left-2 top-2 rounded-full bg-black/70 px-2.5 py-1 text-[11.5px] text-white">{la}</span>
          <span className="absolute right-2 top-2 rounded-full bg-black/70 px-2.5 py-1 text-[11.5px] text-white">{lb}</span>
          <input
            type="range"
            min={0}
            max={100}
            value={pos}
            onChange={(e) => setPos(Number(e.target.value))}
            aria-label={mode === "slide" ? "Deslizar para ver el antes y el después" : "Mezclar las dos fotos"}
            className="absolute inset-0 h-full w-full cursor-ew-resize opacity-0"
          />
        </div>
      )}
    </div>
  );
}

function AddPhoto({
  patientId,
  treatments,
  defaultTreatment,
  photos,
  hasConsent,
  onPoll,
  onClose,
  onSaved,
}: {
  patientId: string;
  treatments: string[];
  defaultTreatment: string;
  photos: Photo[];
  hasConsent: boolean;
  onPoll: () => void;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);

  const [treatment, setTreatment] = useState(defaultTreatment);
  const [area, setArea] = useState("");
  const [angle, setAngle] = useState<Angle>("frente");
  const [stage, setStage] = useState<Stage>(photos.length > 0 ? "control" : "antes");
  const [takenOn, setTakenOn] = useState(localToday());
  const [note, setNote] = useState("");
  const [visible, setVisible] = useState(true);
  // El consentimiento clínico se pide una sola vez por paciente; después ya está registrado.
  const [consent, setConsent] = useState(hasConsent);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const [camera, setCamera] = useState(false);
  const [qr, setQr] = useState<{ image: string; url: string } | null>(null);
  const baseCount = useRef(photos.length);

  // La foto anterior del mismo tratamiento (y mismo ángulo, si hay) hace de contorno en la cámara.
  const reference = useMemo(() => {
    const same = photos.filter((p) => p.treatment.toLowerCase() === treatment.trim().toLowerCase());
    const pick = same.filter((p) => p.angle === angle);
    const pool = pick.length ? pick : same;
    const last = [...pool].sort((x, y) => x.takenOn.localeCompare(y.takenOn)).at(-1);
    return last ? src(last.id) : undefined;
  }, [photos, treatment, angle]);

  // Mientras el QR está abierto, mira si el celular ya dejó fotos.
  useEffect(() => {
    if (!qr) return;
    const t = setInterval(onPoll, 3000);
    return () => clearInterval(t);
  }, [qr, onPoll]);
  useEffect(() => {
    if (qr && photos.length > baseCount.current) onSaved();
  }, [qr, photos.length, onSaved]);

  async function showQr() {
    if (!treatment.trim()) return setError("Indicá qué estás siguiendo (por ejemplo, Botox).");
    if (!consent) return setError("Confirmá que el paciente aceptó que se le saquen fotos.");
    setBusy(true);
    setError("");
    try {
      const r = await fetch(`/api/patients/${patientId}/progress/phone-link`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ treatment: treatment.trim(), area, angle, stage, takenOn, note, visibleToPatient: visible, consent }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error ?? "No se pudo generar el QR.");
      const QRCode = (await import("qrcode")).default;
      baseCount.current = photos.length;
      setQr({ url: d.url, image: await QRCode.toDataURL(d.url, { margin: 1, width: 260 }) });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const preview = useMemo(() => (file ? URL.createObjectURL(file) : ""), [file]);
  useEffect(() => () => (preview ? URL.revokeObjectURL(preview) : undefined), [preview]);

  async function save() {
    if (!file) return setError("Elegí o sacá una foto.");
    if (!treatment.trim()) return setError("Indicá qué estás siguiendo (por ejemplo, Botox).");
    if (!consent) return setError("Confirmá que el paciente aceptó que se le saquen fotos.");
    setBusy(true);
    setError("");
    try {
      const { full, thumb } = await prepareImages(file);
      // 1) metadatos + consentimiento → foto pendiente y URLs firmadas del bucket
      const r = await fetch(`/api/patients/${patientId}/progress`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          treatment: treatment.trim(),
          area,
          angle,
          stage,
          takenOn,
          note,
          visibleToPatient: visible,
          consent,
          width: full.width,
          height: full.height,
        }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error ?? "No se pudo guardar la foto.");
      // 2) subida directa al bucket (no pasa por el servidor)
      await putToBucket(d.uploads, full.blob, thumb.blob);
      // 3) el servidor verifica lo subido y la foto pasa a verse
      const c = await fetch(`/api/progress/${d.photo.id}/confirm`, { method: "POST" });
      const cd = await c.json();
      if (!c.ok || !cd.ok) throw new Error(cd.error ?? "No se pudo confirmar la foto.");
      onSaved();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label="Agregar foto">
      <div className="flex max-h-[92vh] w-full max-w-[560px] flex-col gap-4 overflow-auto rounded-xl border border-neutral-800 bg-surface p-5 light:rounded-[20px] light:border-transparent light:bg-white">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h3 className="font-display text-[18px]">Agregar foto</h3>
            <p className="mt-1 text-[13px] text-neutral-500">Se suma al seguimiento y queda en la historia del paciente.</p>
          </div>
          <button className={BTN} onClick={onClose} aria-label="Cerrar">
            ✕
          </button>
        </div>

        <input ref={input} type="file" accept="image/*" hidden onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        {preview ? (
          <button type="button" onClick={() => setCamera(true)} className="relative overflow-hidden rounded-lg" aria-label="Sacar otra foto">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={preview} alt="Vista previa" className="aspect-[4/3] w-full object-cover" />
          </button>
        ) : (
          <div className="grid gap-2 sm:grid-cols-3">
            <ChoiceButton onClick={() => setCamera(true)} label="Abrir la cámara" hint={reference ? "Con el contorno de la anterior" : "Con guía de encuadre"} />
            <ChoiceButton onClick={showQr} label="Con el celular" hint="Escaneás un QR" disabled={busy} />
            <ChoiceButton onClick={() => input.current?.click()} label="Elegir un archivo" hint="Desde esta computadora" />
          </div>
        )}
        {qr && (
          <div className="flex flex-col items-center gap-2 rounded-lg border border-neutral-800 p-4 text-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={qr.image} alt="QR para sacar las fotos desde el celular" width={200} height={200} className="rounded bg-white p-1" />
            <p className="text-[13px]">Escaneá con el celular y sacá la foto. Va a aparecer acá sola.</p>
            <p className="text-[12px] text-neutral-500">El enlace vence en 20 minutos y solo sirve para este paciente.</p>
          </div>
        )}
        {camera && (
          <GuidedCamera
            title={treatment.trim() ? `${treatment.trim()} · ${ANGLE_LABEL[angle]}` : "Cámara"}
            reference={reference}
            onCancel={() => setCamera(false)}
            onCapture={(f) => {
              setCamera(false);
              setFile(f);
            }}
          />
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-[12px] text-neutral-500">
            Qué se sigue
            <input className={`${FIELD} mt-1`} list="progress-treatments" value={treatment} onChange={(e) => setTreatment(e.target.value)} placeholder="Botox, peeling…" />
            <datalist id="progress-treatments">
              {treatments.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </label>
          <label className="text-[12px] text-neutral-500">
            Zona
            <input className={`${FIELD} mt-1`} value={area} onChange={(e) => setArea(e.target.value)} placeholder="Frente y entrecejo" />
          </label>
          <label className="text-[12px] text-neutral-500">
            Ángulo
            <select className={`${FIELD} mt-1`} value={angle} onChange={(e) => setAngle(e.target.value as Angle)}>
              {ANGLES.map((a) => (
                <option key={a} value={a}>
                  {ANGLE_LABEL[a]}
                </option>
              ))}
            </select>
          </label>
          <label className="text-[12px] text-neutral-500">
            Fecha de la foto
            <input type="date" className={`${FIELD} mt-1`} value={takenOn} max={localToday()} onChange={(e) => setTakenOn(e.target.value)} />
          </label>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-[12px] text-neutral-500">Momento</span>
          <Segmented label="Momento" value={stage} onChange={setStage} options={STAGES.map((s) => ({ value: s, label: STAGE_LABEL[s] }))} />
        </div>
        <label className="text-[12px] text-neutral-500">
          Nota (opcional)
          <textarea className={`${FIELD} mt-1 min-h-16`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
        </label>
        <div className="flex items-center gap-3 text-[13.5px]">
          <span className="flex-1">
            Visible para el paciente
            <span className="block text-[12px] text-neutral-500">Lo ve en su historial</span>
          </span>
          <Switch checked={visible} label="Visible para el paciente" onChange={setVisible} />
        </div>
        {!hasConsent && (
          <label className="flex items-start gap-2.5 text-[12.5px] leading-[1.5] text-neutral-400">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5" />
            El paciente aceptó que se le saquen fotos. Se guardan en su historia y solo las ve el profesional.
          </label>
        )}
        {error && (
          <p role="alert" className="text-[12.5px] text-neutral-300">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button className={`${BTN} h-9 px-3.5! text-[13px]!`} onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          <button className={`${BTN_DARK} h-9 px-4! text-[13px]!`} onClick={save} disabled={busy}>
            {busy ? "Guardando…" : "Guardar foto"}
          </button>
        </div>
      </div>
    </div>
  );
}

function ChoiceButton({ onClick, label, hint, disabled }: { onClick: () => void; label: string; hint: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-neutral-700 px-2 py-5 text-center hover:border-neutral-500 disabled:opacity-50"
    >
      <CamIcon size={20} />
      <span className="text-[13px]">{label}</span>
      <span className="text-[11.5px] text-neutral-500">{hint}</span>
    </button>
  );
}

function CamIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 8h3l2-3h6l2 3h3v11H4zM12 17a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z" />
    </svg>
  );
}
