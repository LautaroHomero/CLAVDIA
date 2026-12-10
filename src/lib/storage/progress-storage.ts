/*
 * Bucket privado de Supabase Storage para las fotos de evolución. Nunca hay URLs públicas: cada lectura
 * pasa por nuestro endpoint (que valida rol y organización) y recibe una URL firmada de ~60 s; la subida
 * va directo del navegador al bucket con una URL firmada de un solo uso. Se habla con la API REST
 * (service role, solo en el servidor) para no sumar dependencias.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { authSecret } from "@/lib/auth/session";

export const SIGNED_READ_SECONDS = 60;

/*
 * Modo local (solo desarrollo): sin SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY y fuera de producción, el "bucket" es la
 * carpeta `.local-storage/` y las URLs firmadas apuntan a /api/dev-storage (mismo origen), firmadas con HMAC igual
 * que las de Supabase: expiran y están atadas a una ruta. En producción este modo no existe.
 */
export const localMode = () => !config() && process.env.NODE_ENV !== "production" && process.env.LOCAL_STORAGE !== "off";
const LOCAL_DIR = () => join(process.cwd(), ".local-storage", bucket());
const SAFE_PATH = /^[\w-]+\/[\w-]+\/[\w-]+(\.thumb)?\.jpg$/;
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

const bucket = () => process.env.PROGRESS_BUCKET || "progress-photos";

function config(): { url: string; key: string } | null {
  const url = process.env.SUPABASE_URL?.replace(/\/+$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url && key ? { url, key } : null;
}

export const storageConfigured = () => config() !== null || localMode();

export class StorageError extends Error {}

async function call(path: string, init: RequestInit): Promise<Response> {
  const c = config();
  if (!c) throw new StorageError("Falta configurar SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY.");
  const res = await fetch(`${c.url}/storage/v1${path}`, {
    ...init,
    headers: { authorization: `Bearer ${c.key}`, apikey: c.key, ...(init.headers ?? {}) },
  });
  return res;
}

const encode = (p: string) => p.split("/").map(encodeURIComponent).join("/");

/** Rutas dentro del bucket: `{org}/{paciente}/{foto}.jpg` y su miniatura. */
export const photoPaths = (orgId: string, patientId: string, photoId: string) => ({
  full: `${orgId}/${patientId}/${photoId}.jpg`,
  thumb: `${orgId}/${patientId}/${photoId}.thumb.jpg`,
});

/** URL firmada (un solo uso) para que el navegador suba directo al bucket con PUT. */
export async function createSignedUploadUrl(path: string): Promise<string> {
  if (localMode()) return localUrl("put", path, 15 * 60);
  const c = config();
  const res = await call(`/object/upload/sign/${bucket()}/${encode(path)}`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  if (!res.ok || !c) throw new StorageError("No se pudo preparar la subida.");
  const { url } = (await res.json()) as { url: string };
  return url.startsWith("http") ? url : `${c.url}/storage/v1${url}`;
}

/** URL firmada de lectura, de vida corta. */
export async function createSignedReadUrl(path: string, seconds = SIGNED_READ_SECONDS): Promise<string | null> {
  if (localMode()) return localUrl("get", path, seconds);
  const c = config();
  const res = await call(`/object/sign/${bucket()}/${encode(path)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ expiresIn: seconds }),
  });
  if (!res.ok || !c) return null;
  const { signedURL } = (await res.json()) as { signedURL: string };
  return signedURL.startsWith("http") ? signedURL : `${c.url}/storage/v1${signedURL}`;
}

/** Baja el objeto (para verificar lo subido). */
export async function downloadObject(path: string): Promise<Buffer | null> {
  if (localMode()) return isSafeLocalPath(path) ? readFile(localFile(path)).catch(() => null) : null;
  const res = await call(`/object/${bucket()}/${encode(path)}`, { method: "GET" });
  return res.ok ? Buffer.from(await res.arrayBuffer()) : null;
}

/** Sube bytes desde el servidor (migración de las fotos que estaban en la base). */
export async function putObject(path: string, bytes: Buffer): Promise<void> {
  if (localMode()) {
    if (!isSafeLocalPath(path)) throw new StorageError("Ruta inválida.");
    await mkdir(dirname(localFile(path)), { recursive: true });
    return writeFile(localFile(path), bytes);
  }
  const res = await call(`/object/${bucket()}/${encode(path)}`, {
    method: "POST",
    headers: { "content-type": "image/jpeg", "x-upsert": "true" },
    body: new Uint8Array(bytes),
  });
  if (!res.ok) throw new StorageError(`No se pudo subir ${path}: ${res.status}`);
}

export async function removeObjects(paths: string[]): Promise<void> {
  if (localMode()) {
    await Promise.all(paths.filter(isSafeLocalPath).map((p) => rm(localFile(p), { force: true })));
    return;
  }
  if (!paths.length) return;
  await call(`/object/${bucket()}`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ prefixes: paths }) });
}
