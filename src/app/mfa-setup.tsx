"use client";

import { useCallback, useEffect, useState } from "react";
import QRCode from "qrcode";

const FIELD =
  "h-11 w-full rounded-md border border-neutral-800 bg-bg px-3 text-[15px] tracking-[0.25em] text-fg placeholder:tracking-normal placeholder:text-neutral-600 transition-colors hover:border-neutral-700 focus:border-fg focus:outline-none light:rounded-full light:border-transparent light:bg-neutral-900 light:focus:border-accent";
const PRIMARY =
  "group h-11 w-full rounded-md border border-accent bg-accent px-4 text-[14px] font-medium text-bg transition-[opacity,transform] hover:opacity-85 active:translate-y-px disabled:opacity-40 light:rounded-full";
const GHOST =
  "h-10 rounded-md border border-neutral-800 px-4 text-[13px] text-neutral-300 transition-colors hover:border-accent-700 hover:bg-accent-900 disabled:opacity-40 light:rounded-full light:border-transparent light:bg-neutral-900";

async function post<T>(url: string, body?: object): Promise<{ ok: boolean; error?: string } & T> {
  try {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
    return await r.json();
  } catch {
    return { ok: false, error: "No se pudo conectar." } as { ok: boolean; error?: string } & T;
  }
}

/** Los códigos de recuperación se muestran UNA vez: hay que copiarlos o descargarlos antes de seguir. */
function RecoveryCodes({ codes, onContinue }: { codes: string[]; onContinue: () => void }) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const text = codes.join("\n");

  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-display text-[26px] font-medium tracking-[-.01em]">Guardá tus códigos de recuperación</h2>
        <p className="mt-1.5 text-[14px] leading-normal text-neutral-400">
          Si perdés o cambiás el teléfono, cada uno de estos códigos te deja entrar <strong className="font-medium text-fg">una vez</strong>.
          No se vuelven a mostrar. Guardalos en un lugar seguro (un gestor de contraseñas, o impresos).
        </p>
      </div>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-md border border-neutral-800 p-3.5 font-mono text-[14px] tracking-wider">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="flex gap-2">
        <button
          type="button"
          className={GHOST}
          onClick={async () => {
            await navigator.clipboard?.writeText(text).catch(() => {});
            setCopied(true);
          }}
        >
          {copied ? "Copiados" : "Copiar"}
        </button>
        <a
          className={`${GHOST} inline-flex items-center`}
          href={`data:text/plain;charset=utf-8,${encodeURIComponent(`Códigos de recuperación de Clavdia\n\n${text}\n`)}`}
          download="clavdia-codigos-de-recuperacion.txt"
        >
          Descargar
        </a>
      </div>
      <label className="flex items-start gap-2.5 text-[13px] leading-normal text-neutral-300">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} className="mt-0.5" />
        Ya guardé mis códigos de recuperación.
      </label>
      <button type="button" disabled={!saved} onClick={onContinue} className={PRIMARY}>
        Continuar
      </button>
    </div>
  );
}

/**
 * Activar el segundo factor: 1) escanear el QR con una app autenticadora, 2) escribir el código que muestra,
 * 3) guardar los códigos de recuperación. El secreto sale del servidor una sola vez, para armar el QR.
 */
export function MfaSetup({ onDone, title = "Activá la verificación en dos pasos" }: { onDone: () => void; title?: string }) {
  const [secret, setSecret] = useState("");
  const [qr, setQr] = useState("");
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const start = useCallback(async () => {
    const r = await post<{ secret?: string; uri?: string }>("/api/auth/mfa/setup");
    if (!r.ok || !r.secret || !r.uri) return setError(r.error ?? "No se pudo empezar la activación.");
    setSecret(r.secret);
    setQr(await QRCode.toDataURL(r.uri, { margin: 1, width: 192 }));
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void start();
  }, [start]);

  async function confirm() {
    setBusy(true);
    setError("");
    const r = await post<{ recoveryCodes?: string[] }>("/api/auth/mfa/enable", { code: code.replace(/\s/g, "") });
    setBusy(false);
    if (!r.ok || !r.recoveryCodes) return setError(r.error ?? "No se pudo activar.");
    setCodes(r.recoveryCodes);
  }

  if (codes) return <RecoveryCodes codes={codes} onContinue={onDone} />;

  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-display text-[26px] font-medium tracking-[-.01em]">{title}</h2>
        <p className="mt-1.5 text-[14px] leading-normal text-neutral-400">
          Como en Klavdia se maneja información médica privada, además de tu contraseña vas a necesitar un código que
          cambia cada 30 segundos.
        </p>
      </div>
      <ol className="space-y-4 text-[13.5px] leading-normal text-neutral-300">
        <li>
          <span className="font-medium text-fg">1.</span> Instalá una app autenticadora en tu teléfono (Google Authenticator,
          Microsoft Authenticator, Authy o la de tu gestor de contraseñas) y escaneá este código:
          <div className="mt-2.5 flex items-center gap-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {qr ? <img src={qr} alt="Código QR para la app autenticadora" width={144} height={144} className="rounded-md bg-white p-1" /> : <div className="h-36 w-36 rounded-md bg-neutral-900" />}
            {secret && (
              <p className="min-w-0 text-[12px] text-neutral-500">
                ¿No podés escanear? Ingresá esta clave a mano:
                <code className="mt-1 block break-all font-mono text-[12.5px] tracking-wider text-neutral-200">{secret.match(/.{1,4}/g)?.join(" ")}</code>
              </p>
            )}
          </div>
        </li>
        <li>
          <span className="font-medium text-fg">2.</span> Escribí el código de 6 dígitos que te muestra la app:
          <input
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            onKeyDown={(e) => e.key === "Enter" && code.length === 6 && !busy && confirm()}
            inputMode="numeric"
            autoComplete="one-time-code"
            aria-label="Código de 6 dígitos"
            placeholder="000000"
            className={`${FIELD} mt-2`}
          />
        </li>
      </ol>
      {error && (
        <p role="alert" className="text-[13px] text-neutral-200">
          {error}
        </p>
      )}
      <button type="button" onClick={confirm} disabled={busy || code.length !== 6 || !secret} className={PRIMARY}>
        {busy ? "Verificando…" : "Activar"}
      </button>
    </div>
  );
}

/** Fila de «Mi perfil»: estado del segundo factor y códigos de recuperación nuevos. */
export function MfaRow({ Row, BTN }: { Row: React.ComponentType<{ children: React.ReactNode }>; BTN: string }) {
  const [state, setState] = useState<{ enabled: boolean; required: boolean; recoveryCodesLeft: number } | null>(null);
  const [mode, setMode] = useState<"idle" | "setup" | "codes" | "disable">("idle");
  const [code, setCode] = useState("");
  const [fresh, setFresh] = useState<string[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await (await fetch("/api/auth/mfa", { cache: "no-store" })).json();
      if (d.ok) setState(d);
    } catch {
      /* sin estado: no se muestra la fila */
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  if (!state) return null;
  const reset = () => {
    setMode("idle");
    setCode("");
    setFresh(null);
    setError("");
    void load();
  };

  return (
    <Row>
      <span className="min-w-0 flex-1">
        Verificación en dos pasos
        <span className="block text-[12.5px] text-neutral-500">
          {state.enabled
            ? `Activada · te quedan ${state.recoveryCodesLeft} códigos de recuperación`
            : state.required
              ? "Obligatoria para el equipo"
              : "Opcional · pide un código del celular al entrar"}
        </span>
      </span>
      {mode === "idle" && !state.enabled && (
        <button type="button" className={BTN} onClick={() => setMode("setup")}>
          Activar
        </button>
      )}
      {mode === "idle" && state.enabled && (
        <button type="button" className={BTN} onClick={() => setMode("codes")}>
          Códigos de recuperación nuevos
        </button>
      )}
      {mode === "idle" && state.enabled && !state.required && (
        <button type="button" className={BTN} onClick={() => setMode("disable")}>
          Desactivar
        </button>
      )}
      {mode === "disable" && (
        <form
          className="flex basis-full flex-wrap items-end gap-3 pt-1"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            const r = await post("/api/auth/mfa/disable", { code: code.replace(/\s/g, "") });
            setBusy(false);
            if (!r.ok) return setError(r.error ?? "No se pudo.");
            reset();
          }}
        >
          <label className="flex flex-col gap-1.5 text-[12px] text-neutral-500">
            Código actual de tu app, para confirmar
            <input
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              inputMode="numeric"
              autoComplete="one-time-code"
              className="h-9 w-40 rounded-md border border-neutral-800 bg-transparent px-2.5 text-[14px] tracking-[0.25em] text-fg focus:border-fg focus:outline-none"
            />
          </label>
          <button type="submit" className={BTN} disabled={busy || code.length !== 6}>
            Desactivar
          </button>
          <button type="button" className={BTN} onClick={reset}>
            Cancelar
          </button>
          {error && <p role="alert" className="basis-full text-[12.5px] text-neutral-200">{error}</p>}
        </form>
      )}
      {mode === "setup" && (
        <div className="basis-full pt-2">
          <MfaSetup onDone={reset} />
        </div>
      )}
      {mode === "codes" && !fresh && (
        <form
          className="flex basis-full flex-wrap items-end gap-3 pt-1"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            const r = await post<{ recoveryCodes?: string[] }>("/api/auth/mfa/recovery-codes", { code: code.replace(/\s/g, "") });
            setBusy(false);
            if (!r.ok || !r.recoveryCodes) return setError(r.error ?? "No se pudo.");
            setFresh(r.recoveryCodes);
          }}
        >
          <label className="flex flex-col gap-1.5 text-[12px] text-neutral-500">
            Código actual de tu app (los anteriores dejan de servir)
            <input
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              inputMode="numeric"
              autoComplete="one-time-code"
              className="h-9 w-40 rounded-md border border-neutral-800 bg-transparent px-2.5 text-[14px] tracking-[0.25em] text-fg focus:border-fg focus:outline-none"
            />
          </label>
          <button type="submit" className={BTN} disabled={busy || code.length !== 6}>
            Generar
          </button>
          <button type="button" className={BTN} onClick={reset}>
            Cancelar
          </button>
          {error && <p role="alert" className="basis-full text-[12.5px] text-neutral-200">{error}</p>}
        </form>
      )}
      {mode === "codes" && fresh && (
        <div className="basis-full pt-2">
          <RecoveryCodes codes={fresh} onContinue={reset} />
        </div>
      )}
    </Row>
  );
}
