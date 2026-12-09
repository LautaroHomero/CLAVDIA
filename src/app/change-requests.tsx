"use client";

import { useState } from "react";
import { BTN, BTN_DARK, CARD, fmtDateTime } from "./system-shared";

export interface ChangeReq {
  id: string;
  kind: "cancel" | "reschedule";
  patientName: string;
  providerName: string;
  reason?: string;
  requestedBy: string;
  createdAt: string;
  currentStart: string | null;
  appointmentStatus: string | null;
}

/** Cambios de turno que esperan aprobación. No muestra nada si no hay. */
export function ChangeRequestsCard({ items, onDone }: { items: ChangeReq[]; onDone: (msg: string) => void }) {
  if (items.length === 0) return null;
  return (
    <aside className={CARD}>
      <h3 className="text-[14px] font-medium tracking-tight text-ink">
        Pedidos de cambio <span className="text-[11px] text-muted">({items.length})</span>
      </h3>
      {items.map((it) => (
        <ChangeRequestRow key={it.id} it={it} onDone={onDone} />
      ))}
    </aside>
  );
}

function ChangeRequestRow({ it, onDone }: { it: ChangeReq; onDone: (msg: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function decide(approved: boolean) {
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/appointment-changes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: it.id, approved }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) {
        setError(d.error ?? "No se pudo procesar.");
        return;
      }
      onDone(approved ? `Cambio aplicado (${it.kind === "cancel" ? "cancelación" : "reprogramación"}).` : "Pedido rechazado.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2 rounded-lg border border-hairline p-3">
      <p className="text-[13px] font-medium text-ink">
        {it.kind === "cancel" ? "Cancelar" : "Reprogramar"} · {it.patientName}
      </p>
      <p className="text-[12px] text-muted">
        {it.providerName} · {fmtDateTime(it.currentStart)}
        {it.reason ? ` · ${it.reason}` : ""}
      </p>
      <p className="text-[11px] text-neutral-500">Pedido por {it.requestedBy}</p>
      {it.appointmentStatus && it.appointmentStatus !== "scheduled" && (
        <p className="text-[11px] text-neutral-300">El turno ya está {it.appointmentStatus}.</p>
      )}
      <div className="flex gap-2">
        <button className={BTN_DARK} disabled={busy} onClick={() => decide(true)}>
          Aprobar
        </button>
        <button className={BTN} disabled={busy} onClick={() => decide(false)}>
          Rechazar
        </button>
      </div>
      {error && <p className="text-[12px] text-neutral-200">{error}</p>}
    </div>
  );
}
