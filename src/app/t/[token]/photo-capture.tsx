"use client";

import { useEffect, useMemo, useState } from "react";
import { GuidedCamera } from "@/app/guided-camera";
import { prepareImages, putToBucket } from "@/app/progress-client";
import { ANGLE_LABEL, STAGE_LABEL, type Angle, type Stage } from "@/lib/progress-labels";
import { errorText } from "@/lib/domain/messages";

const PRIMARY = "w-full rounded-md border border-accent bg-accent px-4 py-3 text-[15px] font-medium text-bg disabled:opacity-40 light:rounded-full";
const GHOST = "w-full rounded-md border border-neutral-800 px-4 py-3 text-[15px] text-neutral-300 disabled:opacity-40 light:rounded-full";

/** Celular del profesional (QR): saca la foto con el contorno de la anterior y la deja en el seguimiento del paciente. */
export function PhotoCapture({ token, treatment, angle, stage, hasRef }: { token: string; treatment: string; angle: string; stage: string; hasRef: boolean }) {
  const [camera, setCamera] = useState(false);
  const [shot, setShot] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(0);
  const [error, setError] = useState("");
  const preview = useMemo(() => (shot ? URL.createObjectURL(shot) : ""), [shot]);
  useEffect(() => () => (preview ? URL.revokeObjectURL(preview) : undefined), [preview]);

  async function send() {
    if (!shot) return;
    setBusy(true);
    setError("");
    try {
      const { full, thumb } = await prepareImages(shot);
      const post = async (b: object) => {
        const r = await fetch("/api/t/foto", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token, ...b }) });
        const d = await r.json();
        if (!r.ok || !d.ok) throw new Error(d.error ?? "No se pudo guardar la foto.");
        return d;
      };
      const d = await post({ action: "prepare", width: full.width, height: full.height });
      await putToBucket(d.uploads, full.blob, thumb.blob);
      await post({ action: "confirm", photoId: d.photoId });
      setSent((n) => n + 1);
      setShot(null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-2xl bg-surface p-[18px] shadow-sm">
        <p className="text-[13px] text-neutral-500">Foto de evolución</p>
        <p className="text-[18px] font-medium">{treatment}</p>
        <p className="text-[13px] text-neutral-400">
          {ANGLE_LABEL[angle as Angle] ?? angle} · {STAGE_LABEL[stage as Stage] ?? stage}
        </p>
      </div>

      {sent > 0 && !shot && (
        <p role="status" className="rounded-xl bg-surface px-4 py-3 text-[14px]">
          ✓ {sent === 1 ? "Foto enviada a la computadora." : `${sent} fotos enviadas a la computadora.`}
        </p>
      )}

      {shot ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={preview} alt="Foto sacada" className="w-full rounded-xl" />
          {error && (
            <p role="alert" className="text-[13px] text-neutral-300">
              {error}
            </p>
          )}
          <button className={PRIMARY} onClick={send} disabled={busy}>
            {busy ? "Enviando…" : "Usar esta foto"}
          </button>
          <button className={GHOST} onClick={() => setShot(null)} disabled={busy}>
            Repetir
          </button>
        </>
      ) : (
        <button className={PRIMARY} onClick={() => setCamera(true)}>
          {sent > 0 ? "Sacar otra foto" : "Abrir la cámara"}
        </button>
      )}

      {camera && (
        <GuidedCamera
          title={`${treatment} · ${ANGLE_LABEL[angle as Angle] ?? angle}`}
          reference={hasRef ? `/api/t/foto?token=${encodeURIComponent(token)}` : undefined}
          onCancel={() => setCamera(false)}
          onCapture={(f) => {
            setCamera(false);
            setShot(f);
          }}
        />
      )}
    </div>
  );
}
