"use client";

import { useCallback, useEffect, useState } from "react";
import { BTN_GHOST } from "./ui";

type Item = {
  id: string;
  kind: "consulta" | "tratamiento" | "producto";
  name: string;
  amount: number;
  providerName: string | null;
  durationMinutes: number | null;
  patientBookable: boolean;
};

const ars = (n: number) => `$${n.toLocaleString("es-AR")}`;

/**
 * Prácticas reservables: cuánto dura cada una (si dura más que un turno, la reserva ocupa horarios
 * seguidos) y si el paciente puede elegirla solo. Los precios se editan en Caja / con el asistente.
 */
export function PracticasPanel({ onDone }: { onDone: (msg: string) => void }) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [canEdit, setCanEdit] = useState(false);

  const load = useCallback(async () => {
    const d = await fetch("/api/prices", { cache: "no-store" }).then((r) => r.json());
    if (!d.ok) return;
    setItems((d.items as Item[]).filter((i) => i.kind !== "producto"));
    setCanEdit(Boolean(d.canEdit));
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  if (!items || items.length === 0) return null;

  return (
    <div className="space-y-2">
      <h3 className="text-[11px] uppercase tracking-[.08em] text-neutral-500">Prácticas reservables</h3>
      <p className="text-[12px] text-muted">
        Duración de cada práctica (vacío = un turno) y si los pacientes pueden elegirla solos. Una práctica que
        dura más de un turno ocupa horarios seguidos.
        {!canEdit && " Solo quien edita precios puede cambiar esto."}
      </p>
      <div className="divide-y divide-neutral-800 rounded-md border border-neutral-800">
        {items.map((i) => (
          <PracticaRow
            key={`${i.id}:${i.durationMinutes}:${i.patientBookable}`}
            item={i}
            canEdit={canEdit}
            onSaved={(m) => {
              onDone(m);
              void load();
            }}
          />
        ))}
      </div>
    </div>
  );
}

function PracticaRow({ item, canEdit, onSaved }: { item: Item; canEdit: boolean; onSaved: (msg: string) => void }) {
  const initial = item.durationMinutes ? String(item.durationMinutes) : "";
  const [duration, setDuration] = useState(initial);
  const [bookable, setBookable] = useState(item.patientBookable);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const dirty = duration !== initial || bookable !== item.patientBookable;

  async function save() {
    const minutes = duration.trim() === "" ? null : Number(duration);
    if (minutes !== null && !Number.isInteger(minutes)) {
      setError("La duración son minutos enteros.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const r = await fetch(`/api/prices/${item.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ durationMinutes: minutes, patientBookable: bookable }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) {
        setError(d.error ?? "No se pudo guardar.");
        return;
      }
      onSaved(`Guardé «${item.name}».`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2 text-[13px]">
      <div className="min-w-[140px] flex-1">
        <p className="truncate font-medium text-ink">{item.name}</p>
        <p className="text-[11px] text-muted">
          {ars(item.amount)}
          {item.providerName ? ` · ${item.providerName}` : " · general"}
        </p>
      </div>
      <label className="flex items-center gap-1.5 text-[12px] text-muted">
        <input
          type="number"
          min={5}
          max={480}
          step={5}
          value={duration}
          disabled={!canEdit}
          onChange={(e) => setDuration(e.target.value)}
          placeholder="turno"
          aria-label={`Duración de ${item.name} en minutos`}
          className="w-[72px] rounded-md border border-hairline bg-transparent px-2 py-1 text-[13px] text-ink"
        />
        min
      </label>
      <label className="flex items-center gap-1.5 text-[12px] text-muted">
        <input type="checkbox" checked={bookable} disabled={!canEdit} onChange={(e) => setBookable(e.target.checked)} />
        Reservable por pacientes
      </label>
      {canEdit && (
        <button className={`${BTN_GHOST} h-8`} disabled={busy || !dirty} onClick={save}>
          Guardar
        </button>
      )}
      {error && <p className="basis-full text-[11px] text-red-600">{error}</p>}
    </div>
  );
}
