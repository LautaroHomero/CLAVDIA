"use client";

import type { ReactNode } from "react";
import { CheckIcon, LockIcon, WarningIcon, WifiSlashIcon, type Icon } from "@phosphor-icons/react";

// Piezas compartidas por las pantallas de importar (pacientes en CSV, historia clínica en PDF):
// el aviso de problema, la barra de avance y la lista de etapas.

export type ProblemKind = "error" | "lock" | "offline";
const PROBLEM_ICON: Record<ProblemKind, Icon> = { error: WarningIcon, lock: LockIcon, offline: WifiSlashIcon };

/** Un problema, dicho claro: qué pasó, por qué y qué hacer. Las acciones van abajo. */
export function Problem({
  kind = "error",
  title,
  children,
  tip,
  actions,
}: {
  kind?: ProblemKind;
  title: string;
  children?: ReactNode;
  tip?: ReactNode;
  actions?: ReactNode;
}) {
  const I = PROBLEM_ICON[kind];
  return (
    <div role="alert" className="flex flex-col gap-4">
      <div className="flex items-start gap-3.5 rounded-xl border border-neutral-600 px-5 py-[18px] light:rounded-[14px] light:border-neutral-700 light:bg-surface">
        <I size={22} weight="regular" className="mt-px shrink-0 text-fg" aria-hidden />
        <div className="min-w-0">
          <h4 className="text-[15px] font-medium">{title}</h4>
          {children && <div className="mt-1 text-[13.5px] leading-normal text-neutral-300">{children}</div>}
          {tip && <p className="mt-2.5 text-[13px] leading-normal text-neutral-400">{tip}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap gap-2.5">{actions}</div>}
    </div>
  );
}

/** Barra de avance. Sin `pct` es indeterminada (no sabemos cuánto falta). */
export function ProgressBar({ pct, label }: { pct?: number; label: string }) {
  const known = typeof pct === "number";
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={known ? Math.round(pct) : undefined}
      className="h-1.5 w-full overflow-hidden rounded-full bg-neutral-800 light:bg-neutral-700"
    >
      <div
        className={`h-full rounded-full bg-fg transition-[width] duration-300 ${known ? "" : "w-2/5 animate-[cl-slide_1.4s_ease-in-out_infinite]"}`}
        style={known ? { width: `${Math.max(2, Math.min(100, pct))}%` } : undefined}
      />
    </div>
  );
}

export type StageState = "done" | "now" | "todo";

export function Stage({ state, title, detail, right }: { state: StageState; title: string; detail?: string; right?: string }) {
  return (
    <div className={`flex items-center gap-3 border-b border-neutral-800 py-3 text-[14px] last:border-b-0 ${state === "todo" ? "text-neutral-500" : ""}`}>
      <span className="flex h-[22px] w-[22px] shrink-0 items-center justify-center" aria-hidden>
        {state === "done" ? (
          <CheckIcon size={16} weight="bold" />
        ) : state === "now" ? (
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-neutral-700 border-t-fg" />
        ) : (
          <span className="h-2 w-2 rounded-full border border-neutral-600" />
        )}
      </span>
      <span className="min-w-0 flex-1">
        {title}
        {detail && <span className="block text-[12.5px] text-neutral-500">{detail}</span>}
      </span>
      {right && <span className="text-[12.5px] tabular-nums text-neutral-500">{right}</span>}
    </div>
  );
}

export interface XhrResult<T> {
  /** 0 = no hubo respuesta (se cortó la conexión). */
  status: number;
  json: T | null;
}

/**
 * Pedido con avance de subida real (fetch no lo da). `onProgress` recibe 0–100 mientras sube el cuerpo;
 * `onUploaded` avisa cuando ya subió todo y solo falta esperar la respuesta.
 */
export function xhrSend<T>(
  method: "POST" | "PUT",
  url: string,
  body: XMLHttpRequestBodyInit,
  opts: { json?: boolean; contentType?: string; onProgress?: (pct: number) => void; onUploaded?: () => void; signal?: AbortSignal } = {},
): Promise<XhrResult<T>> {
  return new Promise((resolve) => {
    const x = new XMLHttpRequest();
    x.open(method, url);
    if (opts.contentType) x.setRequestHeader("content-type", opts.contentType);
    x.upload.onprogress = (e) => e.lengthComputable && opts.onProgress?.((e.loaded / e.total) * 100);
    x.upload.onload = () => {
      opts.onProgress?.(100);
      opts.onUploaded?.();
    };
    x.onload = () => {
      let json: T | null = null;
      try {
        json = JSON.parse(x.responseText) as T;
      } catch {
        /* la respuesta no era JSON (p. ej. la página de error de un proxy) */
      }
      resolve({ status: x.status, json });
    };
    x.onerror = () => resolve({ status: 0, json: null });
    x.onabort = () => resolve({ status: 0, json: null });
    opts.signal?.addEventListener("abort", () => x.abort());
    x.send(body);
  });
}

export const fmtBytes = (n: number) => (n >= 1_048_576 ? `${(n / 1_048_576).toFixed(1).replace(".", ",")} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
export const fmtNum = (n: number) => n.toLocaleString("es-AR");
