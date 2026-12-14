"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { EXPENSE_CATEGORIES } from "@/lib/domain/expense-categories";
import { chipCls } from "./booking-ui";
import { METHOD_LABEL } from "./charge-form";
import { ars, parseArs, send } from "./catalog-view";
import { BTN_DARK, FIELD, localToday } from "./system-shared";

/** Cargar un gasto: qué fue, cuánto, cómo se pagó y de qué día. */
export function ExpenseDialog({ onClose, onDone }: { onClose: () => void; onDone: (msg: string) => void }) {
  const [category, setCategory] = useState("");
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("transferencia");
  const [date, setDate] = useState(localToday());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const n = parseArs(amount);
  const valid = Boolean(category) && Number.isInteger(n) && n > 0 && (category !== "otros" || description.trim().length > 0);

  async function save() {
    setBusy(true);
    setError("");
    const r = await send("/api/expenses", "POST", { category, description, amount: n, method, date });
    setBusy(false);
    if (!r.ok) return setError(r.error ?? "No se pudo guardar.");
    const label = EXPENSE_CATEGORIES.find((c) => c.id === category)?.label ?? "Gasto";
    onDone(`Gasto cargado: ${label} · ${ars(n)}.`);
  }

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Registrar gasto"
        className="flex max-h-[90dvh] w-full max-w-[520px] animate-cl-in flex-col gap-4 overflow-y-auto rounded-t-[18px] border border-neutral-800 bg-bg px-5 pb-6 pt-4 sm:rounded-[18px]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="font-display text-[20px] font-medium">Registrar gasto</h2>
          <button className="shrink-0 text-[13px] text-neutral-400 hover:text-fg" onClick={onClose}>
            Cerrar
          </button>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-[12px] text-neutral-500">Qué fue</span>
          <div className="flex flex-wrap gap-2">
            {EXPENSE_CATEGORIES.map((c) => (
              <button key={c.id} type="button" className={chipCls(category === c.id)} aria-pressed={category === c.id} onClick={() => setCategory(c.id)}>
                {c.label}
              </button>
            ))}
          </div>
        </div>

        <label className="flex flex-col gap-1.5">
          <span className="text-[12px] text-neutral-500">Detalle {category === "otros" ? "" : "(opcional)"}</span>
          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={200}
            placeholder="Ej.: alquiler de diciembre, guantes y gasas"
            className={FIELD}
          />
        </label>

        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-[12px] text-neutral-500">Importe</span>
            <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="numeric" placeholder="$0" className={`${FIELD} tabular-nums`} />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[12px] text-neutral-500">Fecha</span>
            <input type="date" value={date} max={localToday()} onChange={(e) => setDate(e.target.value)} className={FIELD} />
          </label>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-[12px] text-neutral-500">Cómo se pagó</span>
          <div className="flex flex-wrap gap-2">
            {Object.entries(METHOD_LABEL).map(([id, label]) => (
              <button key={id} type="button" className={chipCls(method === id)} aria-pressed={method === id} onClick={() => setMethod(id)}>
                {label}
              </button>
            ))}
          </div>
        </div>

        {error && (
          <p role="alert" className="text-[12.5px] text-neutral-200">
            {error}
          </p>
        )}
        <button type="button" className={`${BTN_DARK} h-11 text-[14px]`} disabled={busy || !valid} onClick={save}>
          {valid ? `Guardar gasto · ${ars(n)}` : "Completá qué fue y el importe"}
        </button>
      </div>
    </div>,
    document.body,
  );
}
