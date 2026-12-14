/*
 * Bucket privado de Cloudflare R2 (compatible con S3) para las fotos de evolución. Nunca hay URLs públicas: cada
 * lectura pasa por nuestro endpoint (que valida rol y organización) y recibe una URL firmada de ~60 s; la subida va
 * directo del navegador al bucket con una URL firmada (PUT) de vida corta. La firma es AWS SigV4 con `aws4fetch`
 * (credenciales solo en el servidor). R2 no limita tamaño ni tipo en la URL firmada: eso lo verifica `confirmUpload`
 * al bajar el objeto (JPEG válido, tamaño máximo) y lo borra si no cumple.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { AwsClient } from "aws4fetch";
import { authSecret } from "@/lib/auth/session";

export const SIGNED_READ_SECONDS = 60;

/*
 * Modo local (solo desarrollo): sin credenciales de R2 y fuera de producción, el "bucket" es la
 * carpeta `.local-storage/` y las URLs firmadas apuntan a /api/dev-storage (mismo origen), firmadas con HMAC igual
 * que las de R2: expiran y están atadas a una ruta. En producción este modo no existe.
 */
export const localMode = () => !config() && process.env.NODE_ENV !== "production" && process.env.LOCAL_STORAGE !== "off";
const LOCAL_DIR = () => join(process.cwd(), ".local-storage", bucket());
const SAFE_PATH = /^[\w-]+\/[\w-]+\/[\w-]+(\.thumb)?\.(jpg|pdf)$/;
export const isSafeLocalPath = (p: string) => SAFE_PATH.test(p);
const localSig = (op: "put" | "get", path: string, exp: number) => createHmac("sha256", `local-storage:${authSecret()}`).update(`${op}:${path}:${exp}`).digest("base64url");
export function verifyLocalSig(op: "put" | "get", path: string, exp: number, sig: string): boolean {
  if (!localMode() || !isSafeLocalPath(path) || !(exp > Date.now())) return false;
  const a = Buffer.from(sig);
  const b = Buffer.from(localSig(op, path, exp));
  return a.length === b.length && timingSafeEqual(a, b);
}
const localUrl = (op: "put" | "get", path: string, seconds: number) => {
  const exp = Date.now() + seconds * 1000;
  return `/api/dev-storage?op=${op}&path=${encodeURIComponent(path)}&exp=${exp}&sig=${localSig(op, path, exp)}`;
};
export const localFile = (path: string) => join(LOCAL_DIR(), path);

const bucket = () => process.env.R2_BUCKET || process.env.PROGRESS_BUCKET || "progress-photos";

interface R2 {
  endpoint: string;
  client: AwsClient;
}
let cached: { key: string; r2: R2 } | null = null;

/** Cloudflare R2: R2_ACCOUNT_ID + R2_ACCESS_KEY_ID + R2_SECRET_ACCESS_KEY (token de API con permiso sobre ese bucket). */
function config(): R2 | null {
  const account = process.env.R2_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  if (!account || !accessKeyId || !secretAccessKey) return null;
  const key = `${account}:${accessKeyId}`;
  if (cached?.key !== key) {
    cached = {
      key,
      r2: { endpoint: process.env.R2_ENDPOINT?.replace(/\/+$/, "") || `https://${account}.r2.cloudflarestorage.com`, client: new AwsClient({ accessKeyId, secretAccessKey, service: "s3", region: "auto" }) },
    };
  }
  return cached.r2;
}

/** Origen del bucket (para la CSP del navegador), o "" si no hay R2. */
export const storageOrigin = () => {
  try {
    return new URL(config()?.endpoint ?? "").origin;
  } catch {
    return "";
  }
};

export const storageConfigured = () => config() !== null || localMode();

export class StorageError extends Error {}

const encode = (p: string) => p.split("/").map(encodeURIComponent).join("/");
const objectUrl = (r2: R2, path: string) => `${r2.endpoint}/${bucket()}/${encode(path)}`;

/** URL con la firma en la query (la usa el navegador, que no puede mandar headers de autorización). */
async function presign(method: "GET" | "PUT", path: string, seconds: number): Promise<string> {
  const r2 = config();
  if (!r2) throw new StorageError("Falta configurar R2_ACCOUNT_ID, R2_ACCESS_KEY_ID y R2_SECRET_ACCESS_KEY.");
  const url = `${objectUrl(r2, path)}?X-Amz-Expires=${seconds}`;
  const signed = await r2.client.sign(new Request(url, { method }), { aws: { signQuery: true } });
  return signed.url;
}

/** Rutas dentro del bucket: `{org}/{paciente}/{foto}.jpg` y su miniatura. */
export const photoPaths = (orgId: string, patientId: string, photoId: string) => ({
  full: `${orgId}/${patientId}/${photoId}.jpg`,
  thumb: `${orgId}/${patientId}/${photoId}.thumb.jpg`,
});

/** URL firmada para que el navegador suba directo al bucket con PUT (vence en 15 minutos). */
export async function createSignedUploadUrl(path: string): Promise<string> {
  if (localMode()) return localUrl("put", path, 15 * 60);
  return presign("PUT", path, 15 * 60);
}

/** URL firmada de lectura, de vida corta. */
export async function createSignedReadUrl(path: string, seconds = SIGNED_READ_SECONDS): Promise<string | null> {
  if (localMode()) return localUrl("get", path, seconds);
  return presign("GET", path, seconds);
}

/** Baja el objeto (para verificar lo subido). */
export async function downloadObject(path: string): Promise<Buffer | null> {
  if (localMode()) return isSafeLocalPath(path) ? readFile(localFile(path)).catch(() => null) : null;
  const r2 = config();
  if (!r2) throw new StorageError("Falta configurar R2.");
  const res = await r2.client.fetch(objectUrl(r2, path), { method: "GET" });
  return res.ok ? Buffer.from(await res.arrayBuffer()) : null;
}

/** Sube bytes desde el servidor (migración de las fotos que estaban en la base). */
export async function putObject(path: string, bytes: Buffer): Promise<void> {
  if (localMode()) {
    if (!isSafeLocalPath(path)) throw new StorageError("Ruta inválida.");
    await mkdir(dirname(localFile(path)), { recursive: true });
    return writeFile(localFile(path), bytes);
  }
  const r2 = config();
  if (!r2) throw new StorageError("Falta configurar R2.");
  const res = await r2.client.fetch(objectUrl(r2, path), { method: "PUT", headers: { "content-type": path.endsWith(".pdf") ? "application/pdf" : "image/jpeg" }, body: new Uint8Array(bytes) });
  if (!res.ok) throw new StorageError(`No se pudo subir ${path}: ${res.status}`);
}

export async function removeObjects(paths: string[]): Promise<void> {
  if (localMode()) {
    await Promise.all(paths.filter(isSafeLocalPath).map((p) => rm(localFile(p), { force: true })));
    return;
  }
  const r2 = config();
  if (!r2 || !paths.length) return;
  await Promise.all(paths.map((p) => r2.client.fetch(objectUrl(r2, p), { method: "DELETE" }).catch(() => null)));
}
