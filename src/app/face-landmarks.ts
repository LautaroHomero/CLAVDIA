import { ALIGN_POINTS, type Pt } from "@/lib/align";

/*
 * Detección de la cara (MediaPipe Face Landmarker) en el navegador. El modelo y el wasm se sirven desde
 * /mediapipe (nuestro propio dominio, ver scripts/mediapipe-setup.mjs): la foto no sale del dispositivo y no
 * se le pide nada a un tercero.
 */

const BASE = "/mediapipe";

type Landmarker = { detect: (img: ImageBitmap) => { faceLandmarks: Pt[][] }; close: () => void };
let landmarker: Promise<Landmarker> | null = null;

function load(): Promise<Landmarker> {
  landmarker ??= (async () => {
    const { FaceLandmarker, FilesetResolver } = await import("@mediapipe/tasks-vision");
    const vision = await FilesetResolver.forVisionTasks(`${BASE}/wasm`);
    const make = (delegate: "GPU" | "CPU") =>
      FaceLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: `${BASE}/face_landmarker.task`, delegate },
        runningMode: "IMAGE",
        numFaces: 1,
      });
    try {
      return (await make("GPU")) as unknown as Landmarker;
    } catch {
      return (await make("CPU")) as unknown as Landmarker;
    }
  })().catch((e) => {
    landmarker = null; // que un fallo (p. ej. sin el modelo) no quede cacheado para siempre
    throw e;
  });
  return landmarker;
}

export interface FaceResult {
  /** Los puntos estables de la cara, normalizados 0..1 sobre la imagen. */
  points: Pt[];
  /** Ancho / alto de la imagen ya con la rotación del EXIF aplicada. */
  aspect: number;
}

const cache = new Map<string, Promise<FaceResult | null>>();

/** Puntos de la cara de una foto (null si no se ve ninguna). Cachea por URL. */
export function faceOf(url: string): Promise<FaceResult | null> {
  let p = cache.get(url);
  if (!p) {
    p = (async () => {
      const res = await fetch(url, { credentials: "same-origin" });
      if (!res.ok) throw new Error("No se pudo leer la foto.");
      const bmp = await createImageBitmap(await res.blob(), { imageOrientation: "from-image" });
      try {
        const lm = await load();
        const face = lm.detect(bmp).faceLandmarks[0];
        if (!face) return null;
        return { points: ALIGN_POINTS.map((i) => ({ x: face[i].x, y: face[i].y })), aspect: bmp.width / bmp.height };
      } finally {
        bmp.close();
      }
    })();
    p.catch(() => cache.delete(url)); // los errores no se cachean; el "no hay cara" sí
    cache.set(url, p);
  }
  return p;
}
