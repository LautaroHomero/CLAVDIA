// Cliente HTTP mínimo contra el backend Next.js. Auth por `Authorization: Bearer`
// (el mismo token firmado que la web guarda en la cookie).

import Constants from "expo-constants";

/**
 * En desarrollo no hace falta configurar nada: el teléfono ya habla con Metro en la Mac
 * (`hostUri` = "192.168.x.x:8081"), así que el backend Next.js está en esa misma IP, puerto 3000.
 * En builds de EAS manda `EXPO_PUBLIC_API_URL` (ver eas.json).
 */
function baseUrl(): string {
  const env = process.env.EXPO_PUBLIC_API_URL;
  if (env) return env.replace(/\/$/, "");
  if (!__DEV__) return "";
  // Sin hostUri (build de debug abierta sin pasar por el CLI de Expo, p. ej. en el simulador): localhost.
  const host = Constants.expoConfig?.hostUri?.split(":")[0] ?? "localhost";
  return `http://${host}:3000`;
}
const BASE = baseUrl();

let token: string | null = null;
let onUnauthorized: (() => void) | null = null;

export function setToken(t: string | null) {
  token = t;
}

export function setUnauthorizedHandler(fn: (() => void) | null) {
  onUnauthorized = fn;
}

/** URL absoluta del backend (para subidas de archivos que no pasan por `api`). */
export const apiUrl = (path: string) => BASE + path;

/** Header de autenticación, para usar fuera de `api` (p. ej. subir audio). */
export const authHeaders = (): Record<string, string> => (token ? { authorization: `Bearer ${token}` } : {});

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** Cuerpo de la respuesta de error (algunos endpoints mandan datos además del mensaje). */
    readonly data?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      method: opts.method ?? "GET",
      headers: {
        accept: "application/json",
        ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new ApiError("Sin conexión. Revisá internet y probá de nuevo.", 0);
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (res.status === 401 && token) onUnauthorized?.();
  if (!res.ok) throw new ApiError(data?.error ?? "Algo salió mal. Probá de nuevo.", res.status, data as Record<string, unknown>);
  return data;
}
