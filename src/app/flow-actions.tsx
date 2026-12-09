"use client";

import { useState } from "react";
import { BTN_GHOST, BTN_PRIMARY } from "./ui";

// Controles de recepción sobre un turno de HOY: llegó → en consulta → atendido, o se fue / ausente / canceló.
// Las transiciones válidas las manda el servidor (`actions`); acá solo se ponen etiquetas y se llama a la API.

export type FlowTarget = "waiting" | "in-progress" | "completed" | "left" | "no-show" | "cancelled" | "scheduled";

const LABEL: Record<FlowTarget, string> = {
  waiting: "Llegó",
  "in-progress": "Pasar a atención",
  completed: "Atendido",
  left: "Se fue",
  "no-show": "Ausente",
  cancelled: "Canceló",
  scheduled: "Deshacer",
};

/** El paso natural de cada estado: el botón grande. */
const PRIMARY: Partial<Record<string, FlowTarget>> = { scheduled: "waiting", waiting: "in-progress", "in-progress": "completed" };

export function FlowActions({
  id,
  who,
  flow,
  actions,
  settled,
  onCharge,
  onDone,
}: {
  id: string;
  who: string;
  flow: string;
  actions: FlowTarget[];
  /** Ya tiene un cobro (no solo seña). */
  settled?: boolean;
  /** Recepción cobra: "Atendido" abre el cobro (y lo cierra al confirmar). */
  onCharge?: (kind: "cobro" | "seña", complete: boolean) => void;
  onDone: (error?: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const primary = PRIMARY[flow] && actions.includes(PRIMARY[flow]!) ? PRIMARY[flow]! : null;
  const more = actions.filter((t) => t !== primary);
  // Cobros: atendido = cobrar; antes de atender se puede cobrar una seña o el total.
  const chargePrimary = onCharge && !settled && (primary === "completed" || flow === "completed");
  const chargeMore: { label: string; kind: "cobro" | "seña" }[] =
    onCharge && !settled && (flow === "scheduled" || flow === "waiting")
      ? [
          { label: "Cobrar seña", kind: "seña" },
          { label: "Cobrar ahora", kind: "cobro" },
        ]
      : [];
  if (!primary && more.length === 0 && !chargePrimary) return null;

  async function go(to: FlowTarget) {
    if (to === "cancelled" && !window.confirm(`¿Cancelar el turno de ${who}? Se libera el horario.`)) return;
    setBusy(true);
    try {
      const r = await fetch(`/api/appointments/${id}/flow`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ to }),
      });
      const d = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      onDone(r.ok && d.ok ? undefined : (d.error ?? "No se pudo cambiar el estado."));
    } catch {
      onDone("No se pudo cambiar el estado.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex items-center gap-2">
      {chargePrimary ? (
        <button disabled={busy} onClick={() => onCharge!("cobro", primary === "completed")} className={`${BTN_PRIMARY} touch-lg h-9`}>
          {primary === "completed" ? "Atendido y cobrar" : "Cobrar"}
        </button>
      ) : (
        primary && (
          <button disabled={busy} onClick={() => go(primary)} className={`${BTN_PRIMARY} touch-lg h-9`}>
            {LABEL[primary]}
          </button>
        )
      )}
      {(more.length > 0 || chargeMore.length > 0 || (chargePrimary && primary === "completed")) && (
        <details className="relative">
          <summary
            className={`${BTN_GHOST} touch-lg h-9 cursor-pointer list-none select-none ${busy ? "pointer-events-none opacity-40" : ""}`}
            aria-label={`Más acciones para ${who}`}
          >
            Más
          </summary>
          <div className="absolute right-0 z-20 mt-1.5 flex min-w-44 flex-col rounded-lg border border-neutral-800 bg-surface p-1 shadow-md">
            {chargeMore.map((c) => (
              <button
                key={c.label}
                disabled={busy}
                onClick={(e) => {
                  (e.currentTarget.closest("details") as HTMLDetailsElement | null)?.removeAttribute("open");
                  onCharge!(c.kind, false);
                }}
                className="touch-lg !justify-start rounded-md px-3 py-2 text-left text-[13.5px] text-neutral-200 hover:bg-accent-900"
              >
                {c.label}
              </button>
            ))}
            {chargePrimary && primary === "completed" && (
              <button
                disabled={busy}
                onClick={(e) => {
                  (e.currentTarget.closest("details") as HTMLDetailsElement | null)?.removeAttribute("open");
                  void go("completed");
                }}
                className="touch-lg !justify-start rounded-md px-3 py-2 text-left text-[13.5px] text-neutral-200 hover:bg-accent-900"
              >
                Atendido, cobrar después
              </button>
            )}
            {more.map((t) => (
              <button
                key={t}
                disabled={busy}
                onClick={(e) => {
                  (e.currentTarget.closest("details") as HTMLDetailsElement | null)?.removeAttribute("open");
                  void go(t);
                }}
                className="touch-lg !justify-start rounded-md px-3 py-2 text-left text-[13.5px] text-neutral-200 hover:bg-accent-900"
              >
                {t === "scheduled" ? (flow === "waiting" ? "Sacar de sala de espera" : "Reabrir turno") : LABEL[t]}
              </button>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
