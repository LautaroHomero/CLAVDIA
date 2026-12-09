"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/*
 * Dictado en el navegador con la Web Speech API (SpeechRecognition).
 *
 * Se eligió por ser lo más concreto: no agrega proveedor ni API key, da
 * resultados parciales en vivo y soporta español rioplatense. Límites
 * conocidos: no separa hablantes (lo hace el modelo al redactar la nota),
 * solo existe en navegadores basados en Chromium y Safari, y en Chrome el
 * audio se procesa en los servidores de Google. Si se cambia de motor (STT
 * propio con acuerdo de confidencialidad), este hook es el único punto a
 * reemplazar: la Consulta solo consume `onFinal` / `interim`.
 */

type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: SpeechResultEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type SpeechResultEvent = {
  resultIndex: number;
  results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
};

function recognitionCtor(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function speechSupported(): boolean {
  return recognitionCtor() !== null;
}

export interface SpeechOptions {
  lang?: string;
  /** Cada frase cerrada por el motor. */
  onFinal: (text: string) => void;
}

export function useSpeechRecognition({ lang = "es-AR", onFinal }: SpeechOptions) {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [supported, setSupported] = useState(true);
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const wantRef = useRef(false);
  const onFinalRef = useRef(onFinal);
  useEffect(() => {
    onFinalRef.current = onFinal;
  });

  useEffect(() => {
    const check = () => setSupported(speechSupported());
    check();
  }, []);

  const start = useCallback(() => {
    const Ctor = recognitionCtor();
    if (!Ctor) {
      setSupported(false);
      return;
    }
    setError(null);
    wantRef.current = true;
    if (recRef.current) {
      try {
        recRef.current.start();
      } catch {
        /* ya estaba corriendo */
      }
      setListening(true);
      return;
    }
    const rec = new Ctor();
    rec.lang = lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (e) => {
      let partial = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        const text = r[0].transcript.trim();
        if (!text) continue;
        if (r.isFinal) onFinalRef.current(text);
        else partial += (partial ? " " : "") + text;
      }
      setInterim(partial);
    };
    rec.onerror = (e) => {
      if (e.error === "no-speech" || e.error === "aborted") return;
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        wantRef.current = false;
        setError("No hay permiso para usar el micrófono.");
      } else {
        setError("Se cortó el dictado. Probá de nuevo.");
      }
    };
    // Chrome corta la sesión tras unos segundos de silencio: si seguimos
    // dictando, la reabrimos sin que se note.
    rec.onend = () => {
      setInterim("");
      if (wantRef.current) {
        try {
          rec.start();
          return;
        } catch {
          /* cae a detenido */
        }
      }
      setListening(false);
    };
    recRef.current = rec;
    try {
      rec.start();
      setListening(true);
    } catch {
      setError("No se pudo iniciar el dictado.");
    }
  }, [lang]);

  const stop = useCallback(() => {
    wantRef.current = false;
    recRef.current?.stop();
    setListening(false);
  }, []);

  useEffect(
    () => () => {
      wantRef.current = false;
      recRef.current?.abort();
    },
    [],
  );

  return { supported, listening, interim, error, start, stop };
}

/**
 * Amplitud del micrófono (RMS suavizado, 0–1) vía Web Audio `AnalyserNode`.
 * No re-renderiza: llama `onLevel` en cada frame para que el caller escriba
 * el estilo directamente (la escala de la esfera).
 */
export function useMicLevel(
  active: boolean,
  onLevel: (level: number) => void,
  /** Tono fundamental (Hz) de cada tramo con voz, unas 20 veces por segundo. */
  onPitch?: (hz: number) => void,
) {
  const cbRef = useRef(onLevel);
  const pitchRef = useRef(onPitch);
  useEffect(() => {
    cbRef.current = onLevel;
    pitchRef.current = onPitch;
  });

  useEffect(() => {
    if (!active) {
      cbRef.current(0);
      return;
    }
    let raf = 0;
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    let cancelled = false;
    let smooth = 0;

    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (cancelled) return;
        ctx = new AudioContext();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 2048;
        ctx.createMediaStreamSource(stream).connect(analyser);
        const buf = new Float32Array(analyser.fftSize);
        let frame = 0;
        const tick = () => {
          analyser.getFloatTimeDomainData(buf);
          if (pitchRef.current && ++frame % 3 === 0) {
            const hz = detectPitch(buf, ctx!.sampleRate);
            if (hz) pitchRef.current(hz);
          }
          let sum = 0;
          for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
          const rms = Math.min(1, Math.sqrt(sum / buf.length) * 4);
          smooth = smooth * 0.8 + rms * 0.2;
          cbRef.current(smooth);
          raf = requestAnimationFrame(tick);
        };
        tick();
      } catch {
        /* sin micrófono: la esfera queda en reposo */
      }
    })();

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
      ctx?.close();
      cbRef.current(0);
    };
  }, [active]);
}

/**
 * Tono fundamental por autocorrelación normalizada (rango de voz humana,
 * 70–400 Hz). Devuelve null si el tramo es silencio o no es una vocal sonora.
 * Es una estimación simple y barata, pensada para comparar voces entre sí.
 */
function detectPitch(buf: Float32Array, sampleRate: number): number | null {
  const n = 1024;
  let energy = 0;
  for (let i = 0; i < n; i++) energy += buf[i] * buf[i];
  if (Math.sqrt(energy / n) < 0.012) return null; // silencio

  const minLag = Math.floor(sampleRate / 400);
  const maxLag = Math.min(Math.floor(sampleRate / 70), buf.length - n - 1);
  const corr = new Float32Array(maxLag + 2);
  let best = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let c = 0;
    let e2 = 0;
    for (let i = 0; i < n; i++) {
      c += buf[i] * buf[i + lag];
      e2 += buf[i + lag] * buf[i + lag];
    }
    corr[lag] = c / Math.sqrt(energy * e2 || 1);
    if (corr[lag] > best) best = corr[lag];
  }
  if (best < 0.6) return null; // no es sonoro (consonantes, ruido)
  // El primer pico cercano al máximo evita saltos de octava.
  for (let lag = minLag + 1; lag < maxLag; lag++) {
    if (corr[lag] >= best * 0.9 && corr[lag] >= corr[lag - 1] && corr[lag] >= corr[lag + 1]) {
      return sampleRate / lag;
    }
  }
  return null;
}
