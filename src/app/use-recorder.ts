"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/*
 * Grabación de la consulta por tramos, para transcribir en el servidor con voces separadas.
 *
 * Cada tramo es un archivo de audio completo (se reinicia el MediaRecorder), así el servidor lo
 * transcribe solo y el texto va apareciendo mientras la consulta sigue. Se corta en el primer
 * silencio después de MIN_CHUNK_MS (para no partir una frase), o sí o sí a MAX_CHUNK_MS.
 * A 64 kbps un tramo de 70 s pesa ~560 KB: entra holgado en el límite de una función serverless.
 *
 * Ahorro: mientras nadie habla (más de PAUSE_AFTER_MS de silencio) el MediaRecorder se pausa, así
 * los silencios y el examen físico callado no se mandan ni se pagan (~30 % menos audio). Al volver
 * la voz se reanuda en ≤ TICK_MS. Un tramo sin voz no se sube (Whisper inventa texto en el silencio).
 *
 * Los tramos se suben de a uno y en orden. Si una subida falla se reintenta; el audio no se guarda
 * en ningún lado (ni acá ni en el servidor).
 */

const MIN_CHUNK_MS = 25_000;
const MAX_CHUNK_MS = 70_000;
const SILENCE_RMS = 0.012;
/** Umbral para pausar: más bajo que el de cortar tramos, para no perder una voz baja o lejana. */
const PAUSE_RMS = 0.005;
const SILENCE_HOLD_MS = 450;
const PAUSE_AFTER_MS = 2_500;
const MIN_VOICED_MS = 600;
const TICK_MS = 50;
const RETRIES = 3;

const MIMES = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus", "audio/webm"];

export function recorderSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.MediaRecorder !== "undefined" &&
    !!navigator.mediaDevices?.getUserMedia
  );
}

function pickMime(): string | undefined {
  return MIMES.find((m) => MediaRecorder.isTypeSupported(m));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function useChunkedRecorder({
  firstBlock,
  upload,
}: {
  /** Número del primer tramo (si se retoma una consulta, sigue la numeración). */
  firstBlock: number;
  /** Sube un tramo. Si tira error, se reintenta. */
  upload: (blob: Blob, block: number) => Promise<void>;
}) {
  const [recording, setRecording] = useState(false);
  const [pending, setPending] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const uploadRef = useRef(upload);
  useEffect(() => {
    uploadRef.current = upload;
  });

  const blockRef = useRef(firstBlock);
  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const queueRef = useRef<Promise<void>>(Promise.resolve());

  const enqueue = useCallback((blob: Blob) => {
    if (blob.size === 0) return;
    const block = blockRef.current++;
    setPending((n) => n + 1);
    queueRef.current = queueRef.current.then(async () => {
      for (let i = 0; i < RETRIES; i++) {
        try {
          await uploadRef.current(blob, block);
          setPending((n) => n - 1);
          return;
        } catch {
          await sleep(1000 * 2 ** i);
        }
      }
      setPending((n) => n - 1);
      setError("No se pudo transcribir un tramo de la consulta. Completá lo que falte a mano.");
    });
  }, []);

  /** Arranca un MediaRecorder nuevo sobre el mismo micrófono; devuelve una promesa que se cumple al cerrarlo. */
  /** Milisegundos con voz del tramo en curso (objeto propio por tramo: onstop llega después de abrir el siguiente). */
  const voicedRef = useRef({ ms: 0 });
  const startSegment = useCallback(
    (stream: MediaStream) => {
      const seg = { ms: 0 };
      voicedRef.current = seg;
      const mimeType = pickMime();
      const rec = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 64_000 });
      const parts: Blob[] = [];
      rec.ondataavailable = (e) => {
        if (e.data.size) parts.push(e.data);
      };
      rec.onstop = () => {
        if (seg.ms < MIN_VOICED_MS) return; // tramo sin voz: no se sube ni se paga
        enqueue(new Blob(parts, { type: rec.mimeType || mimeType || "audio/webm" }));
      };
      rec.start();
      recRef.current = rec;
      return Date.now();
    },
    [enqueue],
  );

  const release = useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    ctxRef.current?.close().catch(() => {});
    ctxRef.current = null;
  }, []);

  const start = useCallback(async () => {
    if (recRef.current?.state === "recording") return;
    setError(null);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        // Para reconocimiento de voz conviene el audio lo más crudo posible: la supresión de ruido
        // del navegador "come" consonantes y la voz del paciente (más lejos del micrófono).
        // La ganancia automática sí ayuda a nivelar las dos voces.
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true, channelCount: 1 },
      });
    } catch {
      setError("No hay permiso para usar el micrófono.");
      return;
    }
    streamRef.current = stream;

    // Detector de silencio para cortar los tramos entre frases.
    const ctx = new AudioContext();
    ctxRef.current = ctx;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const buf = new Float32Array(analyser.fftSize);

    let segStart = startSegment(stream);
    let quietSince = 0;
    let silentSince = 0;
    timerRef.current = setInterval(() => {
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      const quiet = Math.sqrt(sum / buf.length) < SILENCE_RMS;
      const now = Date.now();
      quietSince = quiet ? quietSince || now : 0;
      const rms = Math.sqrt(sum / buf.length);
      const silent = rms < PAUSE_RMS;
      silentSince = silent ? silentSince || now : 0;
      const rec = recRef.current;
      if (!quiet) voicedRef.current.ms += TICK_MS;
      // Pausa solo en silencios largos de verdad; se reanuda con cualquier sonido.
      if (rec?.state === "recording" && silent && now - silentSince >= PAUSE_AFTER_MS) rec.pause();
      else if (rec?.state === "paused" && !silent) rec.resume();
      const age = now - segStart;
      const atPause = quiet && now - quietSince >= SILENCE_HOLD_MS;
      if ((age >= MIN_CHUNK_MS && atPause) || age >= MAX_CHUNK_MS) {
        recRef.current?.stop();
        segStart = startSegment(stream);
        quietSince = 0;
      }
    }, TICK_MS);
    setRecording(true);
  }, [startSegment]);

  /** Corta la grabación y espera a que se transcriban todos los tramos. */
  const stop = useCallback(async () => {
    const rec = recRef.current;
    recRef.current = null;
    if (rec && rec.state !== "inactive") {
      const stopped = new Promise<void>((r) => rec.addEventListener("stop", () => r(), { once: true }));
      rec.stop();
      await stopped;
    }
    release();
    setRecording(false);
    await queueRef.current;
  }, [release]);

  useEffect(
    () => () => {
      recRef.current?.stop();
      release();
    },
    [release],
  );

  return { recording, pending, error, start, stop };
}
