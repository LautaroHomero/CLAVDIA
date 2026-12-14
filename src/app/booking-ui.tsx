"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { BTN_PRIMARY } from "./ui";

// Piezas compartidas del flujo de reserva del paciente (celular): tira de días, horarios en
// chips y hoja inferior. Las usan «Reservar un turno» y «Reprogramar» para que se vean igual.

export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const hhmm = (start: string) => start.slice(11, 16);

/** Ahora en hora local del navegador, "YYYY-MM-DDTHH:MM" (mismo formato naive que los slots). */
function localNowIso(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/**
 * "Ahora" que se actualiza solo (cada 30 s). Los horarios se cargan una vez y la pantalla
 * puede quedar abierta: con esto se dejan de ofrecer los que ya pasaron.
 */
export function useNowIso(): string {
  const [now, setNow] = useState(localNowIso);
  useEffect(() => {
    const t = setInterval(() => setNow(localNowIso()), 30_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** Solo los horarios que todavía no empezaron. */
export const notStarted = <T extends { start: string }>(slots: T[], nowIso: string) =>
  slots.filter((s) => s.start.slice(0, 16) >= nowIso);

export function dayParts(date: string): { wd: string; n: number; mo: string } {
  const d = new Date(`${date.slice(0, 10)}T12:00:00`);
  return {
    wd: cap(d.toLocaleDateString("es-AR", { weekday: "short" }).replace(".", "")),
    n: d.getDate(),
    mo: d.toLocaleDateString("es-AR", { month: "short" }).replace(".", ""),
  };
}
export const dayLabel = (date: string) => {
  const p = dayParts(date);
  return `${p.wd} ${p.n} ${p.mo}`;
};

export const chipCls = (on: boolean) =>
  `h-9 shrink-0 rounded-pill border px-3.5 text-[13px] transition-colors disabled:opacity-40 ${
    on ? "border-accent bg-accent text-bg" : "border-neutral-800 text-neutral-400 hover:border-accent hover:bg-accent hover:text-bg"
  }`;

export const FIELD =
  "h-11 w-full min-w-0 rounded-md border border-neutral-800 bg-bg px-3 text-[14px] text-fg transition-colors placeholder:text-neutral-600 focus:border-fg focus:outline-none light:rounded-full light:border-transparent light:bg-neutral-900 light:px-4";

/** Tira horizontal de días con horarios libres ("Mié / 2"). */
export function DayStrip({ days, active, onPick }: { days: string[]; active: string; onPick: (d: string) => void }) {
  return (
    <div className="-mx-4 mb-2.5 flex gap-2 overflow-x-auto px-4 pb-1" role="group" aria-label="Días con horarios">
      {days.map((d) => {
        const p = dayParts(d);
        const on = d === active;
        return (
          <button
            key={d}
            aria-pressed={on}
            aria-label={dayLabel(d)}
            onClick={() => onPick(d)}
            className={`flex h-[58px] min-w-[54px] shrink-0 flex-col items-center justify-center gap-px rounded-[14px] border px-2.5 transition-colors ${
              on ? "border-accent bg-accent text-bg" : "border-neutral-800 text-neutral-400 hover:border-accent hover:bg-accent hover:text-bg"
            }`}
          >
            <span className="text-[11px]">{p.wd}</span>
            <span className="text-[16px] font-medium">{p.n}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Horarios de un día en chips. `picked` = slotId elegido (o vacío). */
export function TimeChips<T extends { slotId: string; start: string }>({
  slots,
  picked,
  onPick,
  disabled,
}: {
  slots: T[];
  picked: string;
  onPick: (s: T) => void;
  disabled?: boolean;
}) {
  const now = useNowIso();
  const open = notStarted(slots, now);
  if (slots.length > 0 && open.length === 0) {
    return <p className="text-[13px] text-neutral-500">Ya no quedan horarios este día. Elegí otro.</p>;
  }
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Horarios">
      {open.map((s) => (
        <button
          key={s.slotId}
          disabled={disabled}
          className={`${chipCls(picked === s.slotId)} tabular-nums`}
          aria-pressed={picked === s.slotId}
          onClick={() => onPick(s)}
        >
          {hhmm(s.start)}
        </button>
      ))}
    </div>
  );
}

/**
 * Hoja inferior (celular): fondo oscurecido, tirador, título y «Cerrar». Escape o tocar afuera la cierra.
 * Va en un portal al <body>: dentro de una tarjeta animada (transform) un `fixed` quedaría atrapado en ella.
 */
export function Sheet({
  title,
  label,
  onClose,
  children,
}: {
  title: ReactNode;
  label: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/55" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className="flex max-h-[85dvh] w-full max-w-[480px] animate-cl-in flex-col gap-3 overflow-y-auto rounded-t-[18px] border-t border-neutral-800 bg-bg px-4 pt-2.5"
        style={{ paddingBottom: "max(28px, env(safe-area-inset-bottom))" }}
        onClick={(e) => e.stopPropagation()}
      >
        <span aria-hidden className="h-1 w-9 shrink-0 self-center rounded-full bg-neutral-700" />
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="font-display text-[19px] font-medium">{title}</h2>
          <button className="shrink-0 text-[13px] text-neutral-400 hover:text-fg" onClick={onClose}>
            Cerrar
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

type OpenSlot = { slotId: string; start: string; durationMinutes: number; providerId: string; provider: string };

/**
 * Reprogramar (paciente): misma tira de días y horarios que «Reservar», en una hoja. Solo horarios
 * del mismo profesional y consultorio — el servidor lo vuelve a exigir al mover el turno.
 */
export function RescheduleSheet({
  current,
  organizationId,
  providerId,
  providerName,
  needsApproval,
  busy,
  error,
  onPick,
  onClose,
}: {
  /** «Mar 1 dic · 10:00», el turno actual. */
  current: string;
  organizationId?: string;
  providerId?: string;
  providerName?: string;
  needsApproval?: boolean;
  busy: boolean;
  error: string;
  onPick: (slotId: string) => void;
  onClose: () => void;
}) {
  const [slots, setSlots] = useState<OpenSlot[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [day, setDay] = useState("");
  const [slotId, setSlotId] = useState("");

  useEffect(() => {
    let alive = true;
    const q = new URLSearchParams();
    if (organizationId) q.set("organizationId", organizationId);
    if (providerId) q.set("providerId", providerId);
    fetch(`/api/slots?${q.toString()}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (!alive) return;
        if (d.error) setLoadError(d.error);
        else setSlots(d.slots ?? []);
      })
      .catch(() => alive && setLoadError("No pude cargar los horarios. Revisá tu conexión."));
    return () => {
      alive = false;
    };
  }, [organizationId, providerId]);

  const days = useMemo(() => [...new Set((slots ?? []).map((s) => s.start.slice(0, 10)))].slice(0, 14), [slots]);
  const active = days.includes(day) ? day : (days[0] ?? "");
  const times = (slots ?? []).filter((s) => s.start.slice(0, 10) === active);
  const picked = times.find((s) => s.slotId === slotId) ?? null;

  return (
    <Sheet title="Reprogramar" label="Reprogramar turno" onClose={onClose}>
      <p className="-mt-1 text-[13px] text-neutral-400">
        Ahora: {current}
        {providerName ? ` · ${providerName}` : ""}
      </p>
      {!slots && !loadError && <p className="text-[13px] text-neutral-500">Buscando horarios…</p>}
      {loadError && <p className="text-[13px] text-red-500">{loadError}</p>}
      {slots && slots.length === 0 && (
        <p className="text-[13.5px] text-neutral-400">No hay otros horarios libres con este profesional por ahora.</p>
      )}
      {days.length > 0 && (
        <div>
          <DayStrip
            days={days}
            active={active}
            onPick={(d) => {
              setDay(d);
              setSlotId("");
            }}
          />
          <p className="mb-2 text-[12px] text-neutral-500">{dayLabel(active)}</p>
          <TimeChips slots={times} picked={slotId} onPick={(s) => setSlotId(s.slotId)} disabled={busy} />
        </div>
      )}
      {needsApproval && (
        <p className="text-[12.5px] text-neutral-400">Falta menos de 24 h: el cambio queda en revisión del profesional.</p>
      )}
      {error && (
        <p role="alert" className="text-[13px] text-red-500">
          {error}
        </p>
      )}
      <button
        className={`${BTN_PRIMARY} h-11 text-[14px]`}
        disabled={!picked || busy}
        onClick={() => picked && onPick(picked.slotId)}
      >
        {picked ? `Mover a ${dayLabel(picked.start)} · ${hhmm(picked.start)}` : "Elegí un horario nuevo"}
      </button>
    </Sheet>
  );
}
