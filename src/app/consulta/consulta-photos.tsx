"use client";

import { useEffect, useMemo, useState } from "react";
import { ANGLES, ANGLE_LABEL, STAGES, STAGE_LABEL, type Angle, type Stage } from "@/lib/progress-labels";
import { usePoll } from "../assistant/panels";
import { GuidedCamera } from "../guided-camera";
import { Segmented, Switch } from "../page-ui";
import { uploadPhoto } from "../progress-client";
import { ProgressTab } from "../progress-tab";
import { BTN, FIELD, localToday } from "../system-shared";
import { errorText } from "@/lib/domain/messages";

/*
 * Fotos durante la consulta. Un botón en la franja del paciente abre un panel para sacar la foto SIN cortar el dictado
 * (la cámara es solo video; el micrófono sigue donde estaba): con la cámara guiada (contorno de la foto anterior),
 * con el celular por QR, o con un archivo. La foto queda en el seguimiento del paciente y atada a esta consulta.
 */

interface Photo {
  id: string;
  consultationId: string | null;
  treatment: string;
  area: string;
  angle: Angle;
  stage: Stage;
  takenOn: string;
}

const thumb = (id: string) => `/api/progress/${id}?size=thumb`;
const full = (id: string) => `/api/progress/${id}`;

export function ConsultaPhotos({ patientId, patientName, consultationId, readOnly }: { patientId: string; patientName: string; consultationId: string; readOnly: boolean }) {
  const [data, load] = usePoll<{ ok: boolean; photos?: Photo[]; hasConsent?: boolean }>(`/api/patients/${patientId}/progress`, 600_000);
  const [open, setOpen] = useState(false);
  const photos = useMemo(() => (data?.ok ? (data.photos ?? []) : []), [data]);
  const mine = useMemo(() => photos.filter((p) => p.consultationId === consultationId), [photos, consultationId]);

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className={`${BTN} h-8 px-3 text-[12.5px]`}
        aria-label={mine.length ? `Fotos de la consulta (${mine.length})` : "Fotos de la consulta"}
      >
        <CamIcon /> Fotos{mine.length > 0 && <span className="ml-1 rounded-full bg-fg px-1.5 text-[11px] text-bg">{mine.length}</span>}
      </button>
      {open && (
        <Panel
          patientId={patientId}
          patientName={patientName}
          consultationId={consultationId}
          readOnly={readOnly}
          photos={photos}
          mine={mine}
          hasConsent={data?.hasConsent === true}
          reload={load}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function Panel({
  patientId,
  patientName,
  consultationId,
  readOnly,
  photos,
  mine,
  hasConsent,
  reload,
  onClose,
}: {
  patientId: string;
  patientName: string;
  consultationId: string;
  readOnly: boolean;
  photos: Photo[];
  mine: Photo[];
  hasConsent: boolean;
  reload: () => void;
  onClose: () => void;
}) {
  const last = useMemo(() => [...photos].sort((a, b) => a.takenOn.localeCompare(b.takenOn)).at(-1), [photos]);
  const treatments = useMemo(() => [...new Set(photos.map((p) => p.treatment))], [photos]);
  const [treatment, setTreatment] = useState(last?.treatment ?? "");
  const [angle, setAngle] = useState<Angle>("frente");
  const [stage, setStage] = useState<Stage>(photos.length ? "control" : "antes");
  const [visible, setVisible] = useState(true);
  const [consent, setConsent] = useState(false);
  const [camera, setCamera] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [qr, setQr] = useState<{ image: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(0);
  // "Sacar foto" o "Evolución" (la línea de tiempo, comparador y medidas del paciente, sin salir de la consulta).
  const [view, setView] = useState<"foto" | "evolucion">("foto");

  const preview = useMemo(() => (file ? URL.createObjectURL(file) : ""), [file]);
  useEffect(() => () => (preview ? URL.revokeObjectURL(preview) : undefined), [preview]);
  // El consentimiento clínico se pide una vez por paciente: si ya está registrado, no se vuelve a pedir.
  const consentOk = consent || hasConsent;

  // La foto anterior del mismo tratamiento (y ángulo, si hay) es el contorno de la cámara.
  const reference = useMemo(() => {
    const same = photos.filter((p) => p.treatment.toLowerCase() === treatment.trim().toLowerCase());
    const pool = same.some((p) => p.angle === angle) ? same.filter((p) => p.angle === angle) : same;
    const l = [...pool].sort((a, b) => a.takenOn.localeCompare(b.takenOn)).at(-1);
    return l ? full(l.id) : undefined;
  }, [photos, treatment, angle]);

  // Con el QR abierto, mira cada 3 s si el celular ya dejó fotos (y avisa cuántas llegan).
  const [seen, setSeen] = useState(mine.length);
  useEffect(() => {
    if (!qr) return;
    const t = setInterval(reload, 3000);
    return () => clearInterval(t);
  }, [qr, reload]);
  const arrived = qr ? Math.max(0, mine.length - seen) : 0;

  function check(): boolean {
    if (!treatment.trim()) return (setError("Indicá el tratamiento (por ejemplo, Botox)."), false);
    if (!consentOk) return (setError("Confirmá que el paciente aceptó que se le saquen fotos."), false);
    setError("");
    return true;
  }
  const meta = () => ({ treatment: treatment.trim(), angle, stage, takenOn: localToday(), visibleToPatient: visible, consent: consentOk, consultationId });

  async function save() {
    if (!file || !check()) return;
    setBusy(true);
    try {
      await uploadPhoto(patientId, meta(), file);
      setFile(null);
      setSaved((n) => n + 1);
      reload();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function showQr() {
    if (!check()) return;
    setBusy(true);
    try {
      const r = await fetch(`/api/patients/${patientId}/progress/phone-link`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(meta()) });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error ?? "No se pudo generar el QR.");
      const QRCode = (await import("qrcode")).default;
      setSeen(mine.length);
      setQr({ image: await QRCode.toDataURL(d.url, { margin: 1, width: 240 }) });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label="Fotos de la consulta">
      <div className={`flex max-h-[92vh] w-full ${view === "evolucion" ? "max-w-[1120px]" : "max-w-[560px]"} flex-col gap-4 overflow-auto rounded-xl border border-neutral-800 bg-surface p-5 light:rounded-[20px] light:border-transparent light:bg-white`}>
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h3 className="font-display text-[18px]">Fotos de la consulta</h3>
            <p className="mt-1 text-[13px] text-neutral-500">El dictado sigue como está. Las fotos quedan en el seguimiento del paciente y en esta consulta.</p>
          </div>
          <button className={BTN} onClick={onClose} aria-label="Cerrar">
            ✕
          </button>
        </div>

        <div role="group" aria-label="Qué ver" className="flex w-fit rounded-pill border border-neutral-800 p-0.5 text-[12.5px]">
          {(["foto", "evolucion"] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => setView(v)}
              className={`rounded-pill px-3 py-1 transition-colors ${view === v ? "bg-fg text-bg" : "text-neutral-400 hover:text-neutral-200"}`}
            >
              {v === "foto" ? "Sacar foto" : `Evolución${photos.length ? ` · ${photos.length}` : ""}`}
            </button>
          ))}
        </div>

        {view === "evolucion" && <ProgressTab patientId={patientId} patientName={patientName} />}

        {view === "foto" && mine.length > 0 && (
          <div>
            <p className="mb-1.5 text-[12px] text-neutral-500">De esta consulta · {mine.length}</p>
            <div className="flex gap-2 overflow-x-auto pb-1">
              {mine.map((p) => (
                <a key={p.id} href={full(p.id)} target="_blank" rel="noreferrer" className="flex w-24 shrink-0 flex-col gap-1 text-[11.5px]" aria-label={`${p.treatment}, ${STAGE_LABEL[p.stage]}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={thumb(p.id)} alt="" className="aspect-[4/3] w-full rounded-md object-cover" />
                  <span className="truncate text-neutral-400">
                    {p.treatment} · {STAGE_LABEL[p.stage]}
                  </span>
                </a>
              ))}
            </div>
          </div>
        )}

        {view === "foto" && (readOnly ? (
          <p className="text-[13px] text-neutral-400">La consulta está cerrada: ya no se pueden sumar fotos desde acá. Podés agregarlas desde la ficha del paciente.</p>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-[12px] text-neutral-500">
                Qué se sigue
                <input className={`${FIELD} mt-1`} list="consulta-treatments" value={treatment} onChange={(e) => setTreatment(e.target.value)} placeholder="Botox, peeling…" />
                <datalist id="consulta-treatments">
                  {treatments.map((t) => (
                    <option key={t} value={t} />
                  ))}
                </datalist>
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
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="text-[12px] text-neutral-500">Momento</span>
              <Segmented label="Momento" value={stage} onChange={setStage} options={STAGES.map((s) => ({ value: s, label: STAGE_LABEL[s] }))} />
            </div>
            <div className="flex items-center gap-3 text-[13.5px]">
              <span className="flex-1">Visible para el paciente</span>
              <Switch checked={visible} label="Visible para el paciente" onChange={setVisible} />
            </div>
            {!hasConsent && (
              <label className="flex items-start gap-2.5 text-[12.5px] leading-[1.5] text-neutral-400">
                <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5" />
                El paciente aceptó que se le saquen fotos. Se guardan en su historia y solo las ve el profesional.
              </label>
            )}

            {file ? (
              <div className="flex flex-col gap-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={preview} alt="Vista previa" className="max-h-72 w-full rounded-lg object-contain" />
                <div className="flex justify-end gap-2">
                  <button className={`${BTN} h-9 px-3.5 text-[13px]`} onClick={() => setFile(null)} disabled={busy}>
                    Repetir
                  </button>
                  <button className={`${BTN} h-9 border-fg bg-fg px-4 text-[13px] text-bg`} onClick={save} disabled={busy}>
                    {busy ? "Guardando…" : "Guardar foto"}
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid gap-2 sm:grid-cols-3">
                <Choice label="Abrir la cámara" hint={reference ? "Con el contorno de la anterior" : "Con guía de encuadre"} onClick={() => check() && setCamera(true)} />
                <Choice label="Con el celular" hint="Escaneás un QR" onClick={showQr} disabled={busy} />
                <label className="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-neutral-700 px-2 py-4 text-center hover:border-neutral-500">
                  <CamIcon size={20} />
                  <span className="text-[13px]">Elegir un archivo</span>
                  <span className="text-[11.5px] text-neutral-500">Desde esta computadora</span>
                  <input
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (f && check()) setFile(f);
                    }}
                  />
                </label>
              </div>
            )}

            {qr && (
              <div className="flex flex-col items-center gap-2 rounded-lg border border-neutral-800 p-4 text-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={qr.image} alt="QR para sacar las fotos desde el celular" width={190} height={190} className="rounded bg-white p-1" />
                <p className="text-[13px]">Escaneá con el celular y sacá las fotos que quieras.</p>
                <p className="text-[12px] text-neutral-500" aria-live="polite">
                  {arrived > 0 ? `✓ ${arrived} ${arrived === 1 ? "foto recibida" : "fotos recibidas"}` : "Esperando la primera foto…"} · el enlace vence en 20 minutos
                </p>
              </div>
            )}
            {saved > 0 && !file && !qr && (
              <p role="status" className="text-[12.5px] text-neutral-400">
                ✓ Foto guardada en la consulta.
              </p>
            )}
            {error && (
              <p role="alert" className="text-[12.5px] text-neutral-300">
                {error}
              </p>
            )}
          </>
        ))}
      </div>
      {camera && (
        <GuidedCamera
          title={`${treatment.trim()} · ${ANGLE_LABEL[angle]}`}
          reference={reference}
          onCancel={() => setCamera(false)}
          onCapture={(f) => {
            setCamera(false);
            setFile(f);
          }}
        />
      )}
    </div>
  );
}

function Choice({ label, hint, onClick, disabled }: { label: string; hint: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-neutral-700 px-2 py-4 text-center hover:border-neutral-500 disabled:opacity-50"
    >
      <CamIcon size={20} />
      <span className="text-[13px]">{label}</span>
      <span className="text-[11.5px] text-neutral-500">{hint}</span>
    </button>
  );
}

function CamIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 8h3l2-3h6l2 3h3v11H4zM12 17a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z" />
    </svg>
  );
}
