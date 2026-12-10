// Copia el wasm de MediaPipe (de node_modules) a public/mediapipe/wasm para servirlo desde nuestro dominio.
// El modelo (public/mediapipe/face_landmarker.task) va en el repo. Corre solo antes de `dev` y `build`.
import { cpSync, existsSync, mkdirSync } from "node:fs";

const from = "node_modules/@mediapipe/tasks-vision/wasm";
const to = "public/mediapipe/wasm";
if (!existsSync(from)) {
  console.warn("[mediapipe] No está @mediapipe/tasks-vision: la alineación automática no va a funcionar.");
} else {
  mkdirSync(to, { recursive: true });
  cpSync(from, to, { recursive: true });
}
if (!existsSync("public/mediapipe/face_landmarker.task")) {
  console.warn("[mediapipe] Falta public/mediapipe/face_landmarker.task: la alineación automática va a avisar que no tiene el modelo.");
}
