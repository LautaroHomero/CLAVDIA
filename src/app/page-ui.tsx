"use client";

import { useEffect, useRef, useState } from "react";

// Piezas de las pantallas de gestión (Mi perfil, Consultorio, Caja, Prácticas y productos, Equipo).

/** Botón de encabezado de página: más alto que los de fila. */
export const BIG = "h-9! px-4! text-[13px]!";

export function Page({
  title,
  subtitle,
  actions,
  flash,
  children,
}: {
  title: string;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  flash?: string | null;
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[1040px] flex-col gap-6 px-4 pb-12 pt-7 sm:px-10">
        <header className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1 basis-[260px]">
            <h2 className="font-display text-[26px] font-medium leading-tight tracking-[-.01em]">{title}</h2>
            {subtitle && <p className="mt-1.5 text-[14px] text-neutral-400">{subtitle}</p>}
          </div>
          {actions}
        </header>
        {flash && (
          <p role="status" className="animate-cl-in rounded-md bg-surface px-3 py-2 text-[13px] text-neutral-300 shadow-sm">
            {flash}
          </p>
        )}
        {children}
      </div>
    </div>
  );
}

/** Título y explicación a la izquierda, controles a la derecha. */
export function Section({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-3 border-b border-neutral-800 py-[22px] last:border-b-0 md:grid-cols-[220px_minmax(0,1fr)] md:gap-6">
      <div>
        <h3 className="text-[14.5px] font-medium">{title}</h3>
        {description && <p className="mt-1 text-[12.5px] leading-normal text-neutral-500">{description}</p>}
      </div>
      <div className="flex min-w-0 flex-col gap-3">{children}</div>
    </section>
  );
}

export function Row({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`flex flex-wrap items-center gap-3 border-b border-neutral-800 py-3 text-[14px] last:border-b-0 ${className}`}>
      {children}
    </div>
  );
}

export function Field({ label, ...input }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5">
      <span className="text-[12px] text-neutral-500">{label}</span>
      <input
        {...input}
        className="h-9 w-full rounded-md border border-neutral-800 bg-transparent px-3 text-[13.5px] text-fg transition-colors focus:border-accent-700 focus:outline-none disabled:opacity-60 light:rounded-full light:border-transparent light:bg-neutral-900 light:px-3.5 light:focus:border-accent"
      />
    </label>
  );
}

export function Segmented<T extends string>({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  disabled?: boolean;
  onChange: (v: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex w-fit max-w-full flex-wrap rounded-md border border-neutral-800 p-0.5 text-[12.5px] light:rounded-full">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          disabled={disabled}
          onClick={() => value !== o.value && onChange(o.value)}
          className={`rounded-[6px] px-3 py-1.5 transition-colors disabled:opacity-50 light:rounded-full ${
            value === o.value ? "bg-accent-800 text-fg" : "text-neutral-400 hover:text-fg"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({
  checked,
  label,
  disabled,
  onChange,
}: {
  checked: boolean;
  label: string;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-50 ${checked ? "bg-fg" : "bg-neutral-800"}`}
    >
      <span className={`absolute top-0.5 h-4 w-4 rounded-full transition-all ${checked ? "left-[18px] bg-bg" : "left-0.5 bg-neutral-500"}`} />
    </button>
  );
}

export function Tabs<T extends string>({ value, tabs, onChange }: { value: T; tabs: { id: T; label: string }[]; onChange: (t: T) => void }) {
  return (
    <div role="tablist" className="flex flex-wrap gap-1 border-b border-neutral-800">
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          type="button"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={`relative h-10 px-3 text-[13.5px] transition-colors ${value === t.id ? "font-medium text-fg" : "text-neutral-400 hover:text-fg"}`}
        >
          {t.label}
          {value === t.id && <span aria-hidden className="absolute inset-x-3 -bottom-px h-[2px] bg-fg" />}
        </button>
      ))}
    </div>
  );
}

/** Se cierra al tocar afuera o con Escape. */
export function useDismiss<T extends HTMLElement>(open: boolean, close: () => void) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", down);
      document.removeEventListener("keydown", esc);
    };
  }, [open, close]);
  return ref;
}

/** Botón «⋯» con las acciones secundarias de una fila. */
export function MoreMenu({ label, items }: { label: string; items: { label: string; onClick: () => void; disabled?: boolean }[] }) {
  const [open, setOpen] = useState(false);
  const ref = useDismiss<HTMLDivElement>(open, () => setOpen(false));
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="touch-lg h-[26px] w-8 rounded-md border border-neutral-800 text-[13px] text-neutral-300 transition-colors hover:bg-accent-900 light:rounded-full light:border-transparent light:bg-neutral-900"
      >
        ⋯
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-8 z-30 flex w-48 animate-cl-in flex-col rounded-xl bg-surface p-1.5 shadow-lg light:bg-bg">
          {items.map((i) => (
            <button
              key={i.label}
              role="menuitem"
              type="button"
              disabled={i.disabled}
              onClick={() => {
                setOpen(false);
                i.onClick();
              }}
              className="rounded-md px-3 py-2 text-left text-[13px] transition-colors hover:bg-accent-900 disabled:opacity-40"
            >
              {i.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
