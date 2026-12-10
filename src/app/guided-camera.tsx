"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/*
 * Cámara guiada: muestra la foto anterior en transparencia y una guía de encuadre para que el antes y el
 * después sean comparables. Lo que se captura es exactamente lo que se ve en el recuadro (mismo recorte),
 * así que si el recuadro tiene la proporción de la foto anterior, calzan. Si el navegador no da cámara
 * (permiso, HTTP sin certificado), ofrece elegir/sacar la foto con el selector del sistema.
 */

const OVERLAY_OPACITY = 0.35;

export function GuidedCamera({
  reference,
  onCapture,
  onCancel,
  title = "Cámara",
}: {
  /** URL de la foto anterior (mismo origen o redirección firmada). */
  reference?: string;
  onCapture: (file: File) => void;
  onCancel: () => void;
  title?: string;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [ready, setReady] = useState(false);
  const [error, setError] = useState(() =>
    typeof navigator !== "undefined" && !navigator.mediaDevices?.getUserMedia ? "Este navegador no deja usar la cámara desde acá." : "",
  );
  const [showRef, setShowRef] = useState(true);
  const [refRatio, setRefRatio] = useState<number | null>(null);
  const [refOk, setRefOk] = useState(Boolean(reference));
  const ratio = refRatio ?? 3 / 4;

  const stop = useCallback(() => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!navigator.mediaDevices?.getUserMedia) return;
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1920 } }, audio: false })
      .then((s) => {
        if (cancelled) return s.getTracks().forEach((t) => t.stop());
        stop();
        stream.current = s;
        if (video.current) {
          video.current.srcObject = s;
          void video.current.play().then(() => !cancelled && setReady(true));
        }
      })
      .catch(() => !cancelled && setError("No pudimos abrir la cámara. Revisá el permiso del navegador."));
    return () => {
      cancelled = true;
      stop();
    };
  }, [facing, stop]);

  function shoot() {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    // Recorte centrado con la proporción del recuadro (el video se ve con object-cover).
    let sw = v.videoWidth;
    let sh = v.videoHeight;
    if (sw / sh > ratio) sw = sh * ratio;
    else sh = sw / ratio;
    const c = document.createElement("canvas");
    c.width = Math.round(sw);
    c.height = Math.round(sh);
    c.getContext("2d")!.drawImage(v, (v.videoWidth - sw) / 2, (v.videoHeight - sh) / 2, sw, sh, 0, 0, c.width, c.height);
    c.toBlob(
      (b) => {
        if (!b) return setError("No se pudo sacar la foto.");
        stop();
        onCapture(new File([b], "foto.jpg", { type: "image/jpeg" }));
      },
      "image/jpeg",
      0.92,
    );
  }

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-black text-white" role="dialog" aria-modal="true" aria-label={title}>
      <div className="flex items-center gap-3 px-4 py-3">
        <span className="flex-1 text-[14px] font-medium">{title}</span>
        <button className="rounded-full border border-white/30 px-3 py-1.5 text-[13px]" onClick={onCancel}>
          Cerrar
        </button>
      </div>

      <div className="flex min-h-0 flex-1 items-center justify-center px-3">
        {error ? (
          <div className="flex max-w-sm flex-col items-center gap-3 text-center text-[14px]">
            <p>{error}</p>
            <button className="rounded-full bg-white px-4 py-2.5 text-[14px] font-medium text-black" onClick={() => picker.current?.click()}>
              Sacar o elegir una foto
            </button>
          </div>
        ) : (
          <div className="relative max-h-full max-w-full overflow-hidden rounded-lg bg-neutral-900" style={{ aspectRatio: String(ratio), height: "min(100%, 80vh)" }}>
            <video ref={video} playsInline muted className="absolute inset-0 h-full w-full object-cover" />
            {reference && refOk && showRef && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={reference} alt="" aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full object-cover" style={{ opacity: OVERLAY_OPACITY }} />
            )}
            <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              <g stroke="white" strokeOpacity="0.45" strokeWidth="0.3" fill="none" vectorEffect="non-scaling-stroke">
                <path d="M33.3 0V100M66.6 0V100M0 33.3H100M0 66.6H100" />
              </g>
            </svg>
            {!ready && <p className="absolute inset-0 grid place-items-center text-[13px] text-white/70">Abriendo la cámara…</p>}
          </div>
        )}
        {/* Mide la foto anterior para que el recuadro tenga su proporción. */}
        {reference && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={reference}
            alt=""
            hidden
            onLoad={(e) => {
              const i = e.currentTarget;
              if (i.naturalWidth && i.naturalHeight) setRefRatio(i.naturalWidth / i.naturalHeight);
            }}
            onError={() => setRefOk(false)}
          />
        )}
      </div>

      <div className="flex items-center justify-center gap-6 px-4 py-4">
        {reference && refOk ? (
          <button className="w-28 rounded-full border border-white/30 px-3 py-2 text-[13px]" onClick={() => setShowRef((v) => !v)} aria-pressed={showRef}>
            {showRef ? "Ocultar anterior" : "Ver anterior"}
          </button>
        ) : (
          <span className="w-28 text-center text-[12px] text-white/50">Sin foto anterior</span>
        )}
        <button
          onClick={shoot}
          disabled={!ready}
          aria-label="Sacar foto"
          className="grid h-16 w-16 place-items-center rounded-full border-4 border-white disabled:opacity-40"
        >
          <span className="h-11 w-11 rounded-full bg-white" />
        </button>
        <button
          className="w-28 rounded-full border border-white/30 px-3 py-2 text-[13px]"
          onClick={() => {
            setReady(false);
            setFacing((f) => (f === "environment" ? "user" : "environment"));
          }}
        >
          Girar cámara
        </button>
      </div>
      <input ref={picker} type="file" accept="image/*" capture="environment" hidden onChange={(e) => e.target.files?.[0] && onCapture(e.target.files[0])} />
    </div>
  );
}
