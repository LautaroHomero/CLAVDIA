"use client";

import { useState } from "react";
import type { Intake } from "@/lib/db/journey-repo";
import type { LinkView } from "@/lib/domain/patient-journey";
import { errorText } from "@/lib/domain/messages";

const CARD = "flex flex-col gap-1 rounded-2xl bg-surface p-[18px] shadow-sm";
const PRIMARY =
  "w-full rounded-md border border-accent bg-accent px-4 py-3 text-[15px] font-medium text-bg transition-opacity hover:opacity-85 disabled:opacity-40 light:rounded-full";
const GHOST =
  "w-full rounded-md border border-neutral-800 px-4 py-3 text-[15px] text-neutral-300 hover:border-accent-700 disabled:opacity-40 light:rounded-full";
const FIELD =
  "w-full rounded-md border border-neutral-800 bg-surface px-3 py-2.5 text-[15px] text-fg placeholder:text-neutral-600 focus:border-accent-700 focus:outline-none";

const QUESTIONS: { key: keyof Intake; label: string; hint: string; rows: number }[] = [
  { key: "motivo", label: "¿Por qué venís?", hint: "Con tus palabras", rows: 2 },
  { key: "sintomas", label: "¿Qué sentís?", hint: "Dolor, molestias, cambios que notaste", rows: 3 },
  { key: "desde", label: "¿Desde cuándo?", hint: "Ej.: hace una semana", rows: 1 },
  { key: "medicacion", label: "¿Qué remedios tomás hoy?", hint: "Nombre y dosis si la sabés, también los de venta libre", rows: 2 },
  { key: "estudios", label: "¿Te hiciste estudios?", hint: "Cuáles y cuándo. Llevalos a la consulta", rows: 2 },
  { key: "preguntas", label: "¿Qué le querés preguntar?", hint: "Para que no se te olvide", rows: 2 },
];

export function LinkActions({ token, view }: { token: string; view: LinkView }) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState(false);
  const [intake, setIntake] = useState<Partial<Intake>>(view.kind === "turno" ? (view.intake ?? {}) : {});
  const [sureCancel, setSureCancel] = useState(false);

  async function act(action: "confirm" | "cancel" | "intake" | "claim") {
    setBusy(true);
    setError(null);
    try {
      const r = await fetch("/api/t", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, action, intake: action === "intake" ? intake : undefined }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? "No se pudo completar.");
      setDone(j.message);
      setForm(false);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className={CARD}>
        <p className="text-[17px] font-medium">{done}</p>
      </div>
    );
  }

  if (view.kind === "oferta") {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="font-display text-[26px] font-medium leading-tight">Se liberó un turno</h1>
        <div className={CARD}>
          <span className="text-[17px] font-medium">{view.when}</span>
          <span className="text-[14px] text-neutral-400">
            {view.provider} · {view.organization}
          </span>
          {view.replaces && (
            <span className="mt-1 text-[13px] text-neutral-400">Reemplaza tu turno del {view.replaces}.</span>
          )}
        </div>
        {view.available ? (
          <>
            <button className={PRIMARY} disabled={busy} onClick={() => act("claim")}>
              {busy ? "Reservando…" : "Lo quiero"}
            </button>
            <p className="text-[13px] text-neutral-500">Se lo ofrecimos a quienes esperaban: el primero que lo toma se lo queda.</p>
          </>
        ) : (
          <p className="text-[15px] text-neutral-300">Este horario ya no está disponible. Seguís en la lista: te avisamos del próximo.</p>
        )}
        {error && <p className="text-[14px] text-neutral-300">{error}</p>}
      </div>
    );
  }

  if (view.status !== "scheduled") {
    return <p className="text-[15px] text-neutral-300">Este turno ya no está vigente.</p>;
  }

  return (
    <div className="flex flex-col gap-4">
      <h1 className="font-display text-[26px] font-medium leading-tight">Tu turno</h1>
      <div className={CARD}>
        <span className="text-[17px] font-medium">{view.when}</span>
        <span className="text-[14px] text-neutral-400">
          {view.provider} · {view.organization}
        </span>
        <span className="text-[14px] text-neutral-400">{view.reason}</span>
        {view.confirmed && <span className="mt-1 text-[13px] text-accent-300">Asistencia confirmada</span>}
      </div>

      {!form && (
        <>
          {!view.confirmed && (
            <button className={PRIMARY} disabled={busy} onClick={() => act("confirm")}>
              Confirmo que voy
            </button>
          )}
          <button className={view.confirmed ? PRIMARY : GHOST} disabled={busy} onClick={() => setForm(true)}>
            {view.intake ? "Editar lo que le conté al médico" : "Contale al médico cómo estás"}
          </button>
          {view.canChange &&
            (sureCancel ? (
              <div className="flex flex-col gap-2">
                <p className="text-[14px] text-neutral-300">¿Seguro? El horario se le ofrece a otro paciente.</p>
                <div className="flex gap-2">
                  <button className={GHOST} disabled={busy} onClick={() => setSureCancel(false)}>
                    Volver
                  </button>
                  <button className={GHOST} disabled={busy} onClick={() => act("cancel")}>
                    Sí, no puedo ir
                  </button>
                </div>
              </div>
            ) : (
              <button className={GHOST} disabled={busy} onClick={() => setSureCancel(true)}>
                No puedo ir
              </button>
            ))}
        </>
      )}

      {form && (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            act("intake");
          }}
        >
          <p className="text-[14px] leading-[1.5] text-neutral-400">
            Lo lee tu profesional antes de atenderte, así la consulta rinde más. Completá lo que quieras.
          </p>
          {QUESTIONS.map((q) => (
            <label key={q.key} className="flex flex-col gap-1.5">
              <span className="text-[15px]">{q.label}</span>
              <textarea
                rows={q.rows}
                value={intake[q.key] ?? ""}
                placeholder={q.hint}
                maxLength={1500}
                onChange={(e) => setIntake((v) => ({ ...v, [q.key]: e.target.value }))}
                className={FIELD}
              />
            </label>
          ))}
          <button className={PRIMARY} disabled={busy}>
            {busy ? "Enviando…" : "Enviar a mi profesional"}
          </button>
          <button type="button" className={GHOST} disabled={busy} onClick={() => setForm(false)}>
            Volver
          </button>
        </form>
      )}
      {error && <p className="text-[14px] text-neutral-300">{error}</p>}
    </div>
  );
}
