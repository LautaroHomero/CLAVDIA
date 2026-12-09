// Grabación de la consulta por tramos, para transcribir en el servidor (Whisper en Cloudflare).
// Es el equivalente nativo de src/app/use-recorder.ts de la web, con el mismo contrato:
// cada tramo es un archivo de audio completo que se sube a /api/consultations/:id/audio.
//
// - Se corta en el primer silencio después de MIN_CHUNK_MS (para no partir una frase) o sí o sí
//   a MAX_CHUNK_MS. AAC mono a 32 kbps: un tramo de 70 s pesa ~280 KB.
// - Un tramo sin voz no se sube (Whisper inventa texto en el silencio).
// - A diferencia de la web, no se pausa en los silencios: en el teléfono el medidor de nivel se
//   congela con el grabador en pausa, así que no habría cómo saber cuándo vuelve la voz. Igual el
//   servidor filtra el silencio (vad_filter) y el minuto de Whisper cuesta ~USD 0,0005.
// - El audio no queda en el teléfono: cada archivo se borra apenas se sube (o se descarta).

import {
  AudioModule,
  AudioQuality,
  IOSOutputFormat,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  type AudioRecorder,
  type RecordingOptions,
} from "expo-audio";
// Lo mismo que hace `useAudioRecorder` por dentro: aplanar las opciones de la plataforma para el constructor nativo.
import { createRecordingOptions } from "expo-audio/build/utils/options";
import { File, UploadType } from "expo-file-system";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiUrl, authHeaders } from "./api";

const MIN_CHUNK_MS = 25_000;
const MAX_CHUNK_MS = 70_000;
/** dBFS: por debajo es silencio. Los teléfonos traen control de ganancia, el ruido de fondo queda ~-50. */
const SILENCE_DB = -42;
const SILENCE_HOLD_MS = 450;
const MIN_VOICED_MS = 600;
const TICK_MS = 100;
const RETRIES = 3;

const OPTIONS: RecordingOptions = {
  extension: ".m4a",
  sampleRate: 16_000,
  numberOfChannels: 1,
  bitRate: 32_000,
  isMeteringEnabled: true,
  android: { outputFormat: "mpeg4", audioEncoder: "aac", audioSource: "voice_recognition" },
  ios: { outputFormat: IOSOutputFormat.MPEG4AAC, audioQuality: AudioQuality.MEDIUM },
  web: { mimeType: "audio/mp4", bitsPerSecond: 32_000 },
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function discard(uri: string | null) {
  if (!uri) return;
  try {
    new File(uri).delete();
  } catch {
    // ya no estaba
  }
}

export function useChunkedRecorder({
  consultationId,
  firstBlock,
  elapsed,
  onSegments,
}: {
  consultationId: string;
  /** Número del primer tramo (si se retoma una consulta, sigue la numeración). */
  firstBlock: number;
  /** Segundos de consulta hasta ahora (el servidor los guarda con el texto). */
  elapsed: () => number;
  onSegments: (segments: { speaker: "medico" | "paciente" | "?"; text: string; voice?: string }[]) => void;
}) {
  const [recording, setRecording] = useState(false);
  const [pending, setPending] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const cb = useRef({ elapsed, onSegments });
  useEffect(() => {
    cb.current = { elapsed, onSegments };
  });

  const blockRef = useRef(firstBlock);
  const recRef = useRef<AudioRecorder | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const busyRef = useRef(false);

  const enqueue = useCallback(
    (uri: string) => {
      const block = blockRef.current++;
      setPending((n) => n + 1);
      queueRef.current = queueRef.current.then(async () => {
        const url = apiUrl(`/api/consultations/${consultationId}/audio?block=${block}&elapsed=${Math.round(cb.current.elapsed())}`);
        try {
          for (let i = 0; i < RETRIES; i++) {
            try {
              const r = await new File(uri).upload(url, {
                httpMethod: "POST",
                uploadType: UploadType.BINARY_CONTENT,
                headers: { ...authHeaders(), "content-type": "audio/mp4", accept: "application/json" },
              });
              if (r.status >= 500 || r.status === 0) throw new Error(String(r.status));
              const j = JSON.parse(r.body || "{}") as { segments?: Parameters<typeof onSegments>[0]; error?: string };
              if (r.status >= 400) {
                setError(j.error ?? "No se pudo transcribir un tramo de la consulta.");
                return;
              }
              if (j.segments?.length) cb.current.onSegments(j.segments);
              return;
            } catch {
              await sleep(1000 * 2 ** i);
            }
          }
          setError("No se pudo transcribir un tramo de la consulta. Completá lo que falte a mano.");
        } finally {
          discard(uri);
          setPending((n) => n - 1);
        }
      });
    },
    [consultationId],
  );

  /** Prepara y arranca un tramo nuevo (un archivo por tramo, con nombre propio). */
  const startSegment = useCallback(async () => {
    const rec = new AudioModule.AudioRecorder(createRecordingOptions(OPTIONS));
    await rec.prepareToRecordAsync({ ...OPTIONS, fileName: `consulta-${Date.now()}` });
    rec.record();
    recRef.current = rec;
  }, []);

  /** Cierra el tramo en curso y lo encola (o lo descarta si no tuvo voz). */
  const closeSegment = useCallback(
    async (voicedMs: number) => {
      const rec = recRef.current;
      recRef.current = null;
      if (!rec) return;
      try {
        await rec.stop();
      } catch {
        // si falló el stop, igual intentamos con lo que haya
      }
      const uri = rec.uri;
      rec.release();
      if (!uri) return;
      if (voicedMs < MIN_VOICED_MS) discard(uri);
      else enqueue(uri);
    },
    [enqueue],
  );

  const voicedRef = useRef(0);

  const start = useCallback(async () => {
    if (recRef.current || busyRef.current) return;
    setError(null);
    const perm = await requestRecordingPermissionsAsync();
    if (!perm.granted) {
      setError("No hay permiso para usar el micrófono. Activalo en los ajustes del teléfono.");
      return;
    }
    try {
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await startSegment();
    } catch {
      setError("No se pudo empezar a grabar.");
      return;
    }
    voicedRef.current = 0;
    let segStart = Date.now();
    let quietSince = 0;
    timerRef.current = setInterval(() => {
      const rec = recRef.current;
      if (!rec || busyRef.current) return;
      const db = rec.getStatus().metering;
      const quiet = typeof db === "number" ? db < SILENCE_DB : false;
      const now = Date.now();
      quietSince = quiet ? quietSince || now : 0;
      if (!quiet) voicedRef.current += TICK_MS;
      const age = now - segStart;
      const atPause = quiet && now - quietSince >= SILENCE_HOLD_MS;
      if ((age >= MIN_CHUNK_MS && atPause) || age >= MAX_CHUNK_MS) {
        busyRef.current = true;
        const voiced = voicedRef.current;
        voicedRef.current = 0;
        void (async () => {
          await closeSegment(voiced);
          try {
            await startSegment();
          } catch {
            setError("Se cortó la grabación. Tocá Continuar.");
          }
          segStart = Date.now();
          quietSince = 0;
          busyRef.current = false;
        })();
      }
    }, TICK_MS);
    setRecording(true);
  }, [startSegment, closeSegment]);

  /** Corta la grabación y espera a que se transcriban todos los tramos. */
  const stop = useCallback(async () => {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    while (busyRef.current) await sleep(50);
    await closeSegment(voicedRef.current);
    voicedRef.current = 0;
    setRecording(false);
    await queueRef.current;
  }, [closeSegment]);

  useEffect(
    () => () => {
      if (timerRef.current) clearInterval(timerRef.current);
      const rec = recRef.current;
      recRef.current = null;
      if (rec) {
        void rec
          .stop()
          .catch(() => {})
          .then(() => {
            discard(rec.uri);
            rec.release();
          });
      }
    },
    [],
  );

  return { recording, pending, error, start, stop };
}
