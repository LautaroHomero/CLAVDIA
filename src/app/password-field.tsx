"use client";

import { useId, useState } from "react";
import { checkPassword, PASSWORD_MIN, type PasswordContext } from "@/lib/auth/password-policy";

const DEFAULT_INPUT =
  "h-11 w-full rounded-md border border-neutral-800 bg-bg px-3 pr-[72px] text-[14px] text-fg placeholder:text-neutral-600 transition-colors hover:border-neutral-700 focus:border-fg focus:outline-none light:rounded-full light:border-transparent light:bg-neutral-900 light:focus:border-accent";

/** Qué le falta a la contraseña nueva (null = cumple). Es la misma regla que aplica el servidor. */
export function passwordIssue(value: string, context: PasswordContext = {}): string | null {
  const r = checkPassword(value, context);
  return r.ok ? null : r.error;
}

/**
 * Campo de contraseña con «Mostrar». `mode="current"` es para entrar o confirmar quién sos (sin reglas);
 * `mode="new"` es para elegir una y muestra en vivo qué falta. Pensado para gestores de contraseñas
 * (autocomplete correcto) y para pegar frases largas.
 */
export function PasswordField({
  label,
  value,
  onChange,
  mode = "current",
  context,
  onEnter,
  disabled,
  autoFocus,
  inputClassName = DEFAULT_INPUT,
  labelClassName = "block text-[12px] text-neutral-500",
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  mode?: "current" | "new";
  context?: PasswordContext;
  onEnter?: () => void;
  disabled?: boolean;
  autoFocus?: boolean;
  inputClassName?: string;
  labelClassName?: string;
}) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const isNew = mode === "new";
  const missing = Math.max(0, PASSWORD_MIN - [...value].length);
  const issue = isNew && value ? (missing > 0 ? null : passwordIssue(value, context)) : null;

  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className={labelClassName}>
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          type={shown ? "text" : "password"}
          value={value}
          disabled={disabled}
          autoFocus={autoFocus}
          autoComplete={isNew ? "new-password" : "current-password"}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-describedby={isNew ? `${id}-help` : undefined}
          aria-invalid={issue ? true : undefined}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && onEnter?.()}
          className={inputClassName}
        />
        <button
          type="button"
          onClick={() => setShown((s) => !s)}
          aria-pressed={shown}
          className="absolute inset-y-0 right-0 px-3 text-[12px] text-neutral-400 hover:text-fg"
        >
          {shown ? "Ocultar" : "Mostrar"}
        </button>
      </div>
      {isNew && (
        <p id={`${id}-help`} aria-live="polite" className={`text-[12px] leading-normal ${issue ? "text-neutral-200" : "text-neutral-500"}`}>
          {!value
            ? `Mínimo ${PASSWORD_MIN} caracteres. Una frase de varias palabras es fácil de recordar y muy segura.`
            : missing > 0
              ? `Faltan ${missing} caracteres.`
              : (issue ?? "Se ve bien.")}
        </p>
      )}
    </div>
  );
}
