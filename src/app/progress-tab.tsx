"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ANGLES, ANGLE_LABEL, STAGES, STAGE_LABEL, type Angle, type Stage } from "@/lib/progress-labels";
import { usePoll } from "./assistant/panels";
import { Segmented, Switch } from "./page-ui";
import { BTN, BTN_DARK, FIELD, localToday } from "./system-shared";
import { SECTION_TITLE } from "./ui";

/* Evolución con fotos (médico): seguimientos por tratamiento, antes/después, línea de tiempo y comparador. */

interface Photo {
  id: string;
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

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const fmt = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
const src = (id: string, size: "thumb" | "full" = "full") => `/api/progress/${id}${size === "thumb" ? "?size=thumb" : ""}`;

export function ProgressTab({ patientId, patientName }: { patientId: string; patientName: string }) {
  const [data, load] = usePoll<{ ok: boolean; photos?: Photo[]; error?: string }>(`/api/patients/${patientId}/progress`, 600_000);
  const photos = useMemo(() => (data?.ok ? (data.photos ?? []) : null), [data]);
  const [error, setError] = useState("");
  const [treatment, setTreatment] = useState<string | null>(null);
  const [a, setA] = useState<string | null>(null);
  const [b, setB] = useState<string | null>(null);
  const [comparing, setComparing] = useState(false);
  const [adding, setAdding] = useState(false);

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
          Sacá una foto antes de empezar el tratamiento y volvé a sacarla en cada control: así el antes y el después se pueden comparar de verdad.
        </p>
        <button className={`${BTN_DARK} h-10 px-4! text-[13px]!`} onClick={() => setAdding(true)}>
          Agregar la primera foto
        </button>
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
                <button className={BTN} onClick={() => remove(p.id)}>
                  Borrar
                </button>
              </div>
            ))}
          </section>
        </div>
      )}

      {adding && (
        <AddPhoto
          patientId={patientId}
          treatments={groups.map((g) => g.name)}
          defaultTreatment={current?.name ?? ""}
          hasPhotos={photos.length > 0}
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

function Frame({ p, label, wide }: { p: Photo; label: string; wide?: boolean }) {
  return (
    <div className={`relative overflow-hidden rounded-lg bg-neutral-900 light:rounded-[14px] ${wide ? "max-w-[560px]" : ""}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src(p.id)} alt={`Foto del ${fmt(p.takenOn)}`} className="aspect-[4/3] w-full object-cover" />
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
        <span className="text-[12.5px] text-neutral-500">
          {daysBetween(a.takenOn, b.takenOn)} días entre las dos fotos
        </span>
      </div>
      {mode === "side" ? (
        <div className="grid grid-cols-2 gap-2.5">
          <Frame p={a} label={la} />
          <Frame p={b} label={lb} />
        </div>
      ) : (
        <div className="relative aspect-[4/3] w-full select-none overflow-hidden rounded-lg bg-neutral-900 light:rounded-[14px]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src(a.id)} alt={la} className="absolute inset-0 h-full w-full object-cover" />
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

/** Reduce la foto en el navegador: la grande a 1600 px y la miniatura a 320 px, siempre JPEG. */
async function shrink(file: File, max: number, quality: number): Promise<{ blob: Blob; width: number; height: number }> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * k));
  const h = Math.max(1, Math.round(bmp.height * k));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  c.getContext("2d")!.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const blob = await new Promise<Blob | null>((res) => c.toBlob(res, "image/jpeg", quality));
  if (!blob) throw new Error("No se pudo procesar la imagen.");
  return { blob, width: w, height: h };
}

function AddPhoto({
  patientId,
  treatments,
  defaultTreatment,
  hasPhotos,
  onClose,
  onSaved,
}: {
  patientId: string;
  treatments: string[];
  defaultTreatment: string;
  hasPhotos: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);

  const [treatment, setTreatment] = useState(defaultTreatment);
  const [area, setArea] = useState("");
  const [angle, setAngle] = useState<Angle>("frente");
  const [stage, setStage] = useState<Stage>(hasPhotos ? "control" : "antes");
  const [takenOn, setTakenOn] = useState(localToday());
  const [note, setNote] = useState("");
  const [visible, setVisible] = useState(true);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);

  const preview = useMemo(() => (file ? URL.createObjectURL(file) : ""), [file]);
  useEffect(() => () => (preview ? URL.revokeObjectURL(preview) : undefined), [preview]);

  async function save() {
    if (!file) return setError("Elegí o sacá una foto.");
    if (!treatment.trim()) return setError("Indicá qué estás siguiendo (por ejemplo, Botox).");
    if (!consent) return setError("Confirmá que el paciente aceptó que se le saquen fotos.");
    setBusy(true);
    setError("");
    try {
      const full = await shrink(file, 1600, 0.82);
      const thumb = await shrink(file, 320, 0.7);
      const f = new FormData();
      f.set("image", full.blob, "foto.jpg");
      f.set("thumb", thumb.blob, "mini.jpg");
      f.set("width", String(full.width));
      f.set("height", String(full.height));
      f.set("treatment", treatment.trim());
      f.set("area", area);
      f.set("angle", angle);
      f.set("stage", stage);
      f.set("takenOn", takenOn);
      f.set("note", note);
      f.set("visibleToPatient", String(visible));
      const r = await fetch(`/api/patients/${patientId}/progress`, { method: "POST", body: f });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error ?? "No se pudo guardar la foto.");
      onSaved();
    } catch (e) {
      setError((e as Error).message);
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

        <input ref={input} type="file" accept="image/*" capture="environment" hidden onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        {preview ? (
          <button type="button" onClick={() => input.current?.click()} className="relative overflow-hidden rounded-lg" aria-label="Cambiar la foto">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={preview} alt="Vista previa" className="aspect-[4/3] w-full object-cover" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => input.current?.click()}
            className="flex h-40 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-neutral-700 text-[13px] text-neutral-400 hover:border-neutral-500"
          >
            <CamIcon size={22} />
            Sacar o elegir una foto
          </button>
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
        <label className="flex items-start gap-2.5 text-[12.5px] leading-[1.5] text-neutral-400">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5" />
          El paciente aceptó que se le saquen fotos. Se guardan en su historia y solo las ve el profesional.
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
          <button className={`${BTN_DARK} h-9 px-4! text-[13px]!`} onClick={save} disabled={busy}>
            {busy ? "Guardando…" : "Guardar foto"}
          </button>
        </div>
      </div>
    </div>
  );
}

function CamIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 8h3l2-3h6l2 3h3v11H4zM12 17a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z" />
    </svg>
  );
}
