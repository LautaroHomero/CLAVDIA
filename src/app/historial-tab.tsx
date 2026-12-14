"use client";

import { useState } from "react";
import { usePoll } from "./assistant/panels";
import { errorText } from "@/lib/domain/messages";

type Visit = { id: string; date: string; time: string; reason: string; status: string; professional: string; organization: string };
type Data = {
  ok: boolean;
  visits: Visit[];
  labs: { id: string; date: string; panel: string; reviewed: boolean; summary: string }[];
  medications: { name: string; dose: string; chronic: boolean }[];
};

const STATUS: Record<string, string> = {
  completed: "Atendido",
  cancelled: "Cancelado",
  "no-show": "No asististe",
  scheduled: "Sin cerrar",
  "in-progress": "En curso",
};

const fmt = (d: string) =>
  new Date(`${d}T12:00:00`).toLocaleDateString("es-AR", { weekday: "short", day: "numeric", month: "short", year: "numeric" });

/** Historial del paciente: turnos pasados, estudios y medicación. Solo lectura. */
export function HistorialTab() {
  const [data] = usePoll<Data>("/api/history", 60_000);
  if (!data) return <p className="px-5 pt-6 text-[13.5px] text-neutral-400">Cargando tu historial…</p>;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-6 pt-5">
      <div>
        <h1 className="font-display text-[24px] font-medium leading-tight tracking-[-.01em]">Historial</h1>
        <p className="mt-1 text-[13.5px] text-neutral-400">Tus consultas, estudios y medicación.</p>
      </div>
      <section aria-labelledby="h-visits" className="space-y-4">
        <h2 id="h-visits" className="text-[11px] uppercase tracking-[.08em] text-neutral-500">Mis consultas</h2>
        {data.visits.length === 0 && <p className="text-[13.5px] text-neutral-400">Todavía no tenés consultas anteriores.</p>}
        {data.visits.map((v) => (
          <article key={v.id} className="flex flex-col gap-2 rounded-lg border border-neutral-800 bg-surface p-3.5 light:rounded-[14px] light:border-transparent">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-[14px] font-medium">{fmt(v.date)} · {v.time}</span>
              <span className="shrink-0 text-[12px] text-neutral-500">{STATUS[v.status] ?? v.status}</span>
            </div>
            <p className="text-[13.5px] text-neutral-300">{v.reason}</p>
            <p className="text-[12.5px] text-neutral-500">{[v.professional, v.organization].filter(Boolean).join(" · ")}</p>
          </article>
        ))}
      </section>

      {data.labs.length > 0 && (
        <section aria-labelledby="h-labs" className="space-y-4">
          <h2 id="h-labs" className="text-[11px] uppercase tracking-[.08em] text-neutral-500">Estudios</h2>
          {data.labs.map((l) => (
            <article key={l.id} className="flex flex-col gap-2 rounded-lg border border-neutral-800 bg-surface p-3.5 light:rounded-[14px] light:border-transparent">
              <span className="text-[14px] font-medium">{l.panel}</span>
              <p className="text-[13.5px] text-neutral-300">
                {l.reviewed ? l.summary : "Tu profesional todavía lo está revisando."}
              </p>
              <p className="text-[12.5px] text-neutral-500">{fmt(l.date)}</p>
            </article>
          ))}
        </section>
      )}

      <SharingSection />

      {data.medications.length > 0 && (
        <section aria-labelledby="h-meds" className="space-y-2.5">
          <h2 id="h-meds" className="text-[11px] uppercase tracking-[.08em] text-neutral-500">Mi medicación</h2>
          <ul className="divide-y divide-neutral-800 rounded-lg border border-neutral-800 bg-surface light:rounded-[14px] light:border-transparent">
            {data.medications.map((m) => (
              <li key={m.name} className="flex items-baseline justify-between gap-3 px-3.5 py-2.5 text-[13.5px]">
                <span>{m.name} <span className="text-neutral-500">{m.dose}</span></span>
                {m.chronic && <span className="text-[12px] text-neutral-500">Crónica</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

type Sharing = { organizations: { organizationId: string; name: string; shareHistory: boolean }[] };

/**
 * Consentimiento: el paciente decide qué consultorio puede ver lo que le anotaron en los OTROS.
 * Solo tiene sentido con dos consultorios o más.
 */
function SharingSection() {
  const [data, reload] = usePoll<Sharing>("/api/history/sharing", 300_000);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!data || data.organizations.length < 2) return null;

  async function toggle(organizationId: string, share: boolean) {
    setBusy(organizationId);
    setError(null);
    try {
      const r = await fetch("/api/history/sharing", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ organizationId, share }),
      });
      if (!r.ok) throw new Error((await r.json()).error ?? "No se pudo guardar.");
      reload();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby="h-share" className="space-y-2.5">
      <h2 id="h-share" className="text-[11px] uppercase tracking-[.08em] text-neutral-500">Quién ve tu historia</h2>
      <p className="text-[13px] leading-[1.45] text-neutral-400">
        Cada consultorio ve lo que te atendieron ahí. Si habilitás uno, también ve lo que te anotaron en los demás
        (así no tenés que contar todo de nuevo). Tus alergias y medicación las ven siempre, por seguridad.
      </p>
      <ul className="divide-y divide-neutral-800 rounded-lg border border-neutral-800 bg-surface light:rounded-[14px] light:border-transparent">
        {data.organizations.map((o) => (
          <li key={o.organizationId} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-[13.5px]">
            <span>{o.name}</span>
            <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-neutral-400">
              {o.shareHistory ? "Ve todo" : "Solo lo suyo"}
              <input
                type="checkbox"
                role="switch"
                checked={o.shareHistory}
                disabled={busy === o.organizationId}
                onChange={(e) => toggle(o.organizationId, e.target.checked)}
                className="accent-[var(--cl-accent)]"
              />
            </label>
          </li>
        ))}
      </ul>
      {error && <p className="text-[12.5px] text-neutral-300">{error}</p>}
    </section>
  );
}
