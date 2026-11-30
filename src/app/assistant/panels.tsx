"use client";

import { useEffect, useState } from "react";
import {
  CalendarBlankIcon,
  CheckCircleIcon,
  PauseCircleIcon,
  PillIcon,
  WarningIcon,
  XCircleIcon,
} from "@phosphor-icons/react";
import type { PatientBriefing } from "@/lib/domain/briefing";
import type { PendingHumanRequest } from "@/lib/approvals/types";
import { Pill, Pulse, SECTION_TITLE, Spinner } from "../ui";
import type { ChatRequest, TraceNode } from "./messages";

/** Polling simple a un endpoint JSON. */
export function usePoll<T>(url: string | null, ms: number): [T | null, () => void] {
  const [data, setData] = useState<T | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!url) return;
    let alive = true;
    // No consultar mientras la pestaña está oculta (celular bloqueado, otra pestaña): ahorra
    // base de datos y batería. Al volver se refresca de inmediato.
    const load = async () => {
      if (document.hidden) return;
      try {
        const r = await fetch(url, { cache: "no-store" });
        if (alive && r.ok) setData((await r.json()) as T);
      } catch {
        /* ignore */
      }
    };
    const onVisible = () => {
      if (!document.hidden) load();
    };
    load();
    const id = setInterval(load, ms);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [url, ms, tick]);
  return [data, () => setTick((t) => t + 1)];
}

// ---------------------------------------------------------------------------
// Paciente en contexto
// ---------------------------------------------------------------------------

export function PatientContext({ briefing }: { briefing: PatientBriefing | null }) {
  const d = briefing?.data;
  return (
    <section className="flex flex-col gap-2.5">
      <h3 className={SECTION_TITLE}>Paciente en contexto</h3>
      {!d ? (
        <div className="rounded-lg border border-dashed border-neutral-800 px-4 py-[18px] text-[13px] leading-normal text-neutral-400">
          La ficha aparece acá cuando Klavdia identifica al paciente.
        </div>
      ) : (
        <div
          key={briefing?.patientId}
          className="flex animate-cl-in flex-col gap-3 rounded-lg bg-surface px-4 py-3.5 shadow-sm [animation-duration:.4s]"
        >
          <div className="flex flex-col gap-[3px]">
            <span className="text-[16px] font-medium">{d.fullName}</span>
            <span className="text-[12px] text-neutral-400">
              {d.age} años · DNI {d.dni} · {d.coverage}
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <span className="flex items-center gap-[5px] rounded-pill border border-accent-700 px-2 py-[3px] text-[11.5px] text-accent-200">
              <WarningIcon size={12} />
              {d.allergies.length ? d.allergies.join(", ") : "Sin alergias conocidas"}
            </span>
            {d.outstandingInvoices.map((i) => (
              <span key={i.id} className="rounded-pill bg-neutral-900 px-2 py-[3px] text-[11.5px] text-neutral-300">
                Factura impaga · ${i.amount.toLocaleString("es-AR")}
              </span>
            ))}
            {d.pendingLabResults.map((l) => (
              <span key={l.id} className="rounded-pill bg-neutral-900 px-2 py-[3px] text-[11.5px] text-neutral-300">
                Resultado sin revisar · {l.panel}
              </span>
            ))}
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-[11px] text-neutral-500">Antecedentes</span>
            {d.activeConditions.length ? (
              d.activeConditions.map((c) => (
                <span key={c} className="text-[13px] text-neutral-200">
                  {c}
                </span>
              ))
            ) : (
              <span className="text-[13px] text-neutral-400">Sin condiciones activas</span>
            )}
          </div>
          {d.medications.length > 0 && (
            <div className="flex flex-col gap-1">
              <span className="text-[11px] text-neutral-500">Medicación</span>
              {d.medications.map((m) => (
                <span key={m.name} className="flex items-center gap-1.5 text-[13px] text-neutral-200">
                  <PillIcon size={13} className="shrink-0 text-neutral-500" />
                  {m.name} {m.dose}
                  {m.chronic && <span className="text-neutral-500">· crónica</span>}
                </span>
              ))}
            </div>
          )}
          <div className="flex items-center gap-1.5 text-[12.5px] text-neutral-300">
            <CalendarBlankIcon size={13} className="shrink-0 text-neutral-500" />
            {d.upcomingAppointments[0]
              ? `${d.upcomingAppointments[0].when} · ${d.upcomingAppointments[0].provider}`
              : "Sin turnos próximos"}
          </div>
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Pedidos al profesional (derivados del hilo)
// ---------------------------------------------------------------------------

export function RequestsList({ items, title }: { items: ChatRequest[]; title: string }) {
  return (
    <section className="flex flex-col gap-2.5">
      <h3 className={SECTION_TITLE}>{title}</h3>
      {items.length === 0 && <p className="text-[13px] text-neutral-400">Sin pedidos abiertos.</p>}
      {items.map((r) => (
        <div key={r.token} className="flex animate-cl-in items-start gap-2.5 rounded-lg bg-surface px-3 py-2.5 shadow-sm">
          <span className="mt-1 flex">
            {r.status === "pending" ? (
              <Pulse />
            ) : r.status === "approved" ? (
              <CheckCircleIcon weight="fill" size={15} className="text-accent" />
            ) : (
              <XCircleIcon weight="fill" size={15} className="text-neutral-400" />
            )}
          </span>
          <span className="flex flex-col gap-0.5">
            <span className="text-[13px]">{r.title}</span>
            <span className="text-[12px] text-neutral-400">
              {r.status === "pending"
                ? "Esperando respuesta del profesional"
                : `${r.status === "approved" ? "Aprobado" : "Rechazado"}${r.by ? ` · ${r.by}` : ""}`}
            </span>
          </span>
        </div>
      ))}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Recorrido del workflow (1b)
// ---------------------------------------------------------------------------

export function TraceView({ nodes, status }: { nodes: TraceNode[]; status: string }) {
  const waiting = nodes.some((n) => n.st === "wait");
  const label = !nodes.length
    ? "Sin actividad"
    : waiting
      ? "En pausa"
      : status === "submitted" || status === "streaming"
        ? "En curso"
        : "Completado";
  return (
    <section className="flex flex-col gap-[18px]">
      <div className="flex items-center justify-between">
        <span className="text-[13px] font-medium">Recorrido del workflow</span>
        <Pill>{label}</Pill>
      </div>
      {!nodes.length && (
        <p className="text-[13px] leading-[1.55] text-neutral-400">
          Cada paso que da Klavdia aparece acá: búsquedas, resúmenes y pedidos a personas.
        </p>
      )}
      <div className="flex flex-col">
        {nodes.map((t, i) => (
          <div key={i} className="grid animate-cl-in grid-cols-[18px_1fr] gap-2.5">
            <div className="flex flex-col items-center">
              <span className="flex h-[18px] items-center justify-center">
                {t.st === "run" ? (
                  <Spinner />
                ) : t.st === "wait" ? (
                  <Pulse />
                ) : (
                  <span className="h-[7px] w-[7px] rounded-full bg-accent" />
                )}
              </span>
              {i < nodes.length - 1 && <span className="min-h-3 w-px flex-1 bg-neutral-800" />}
            </div>
            <div className="flex flex-col gap-0.5 pb-4">
              <span className="text-[13px] text-neutral-200">{t.label}</span>
              <span className="font-mono text-[11px] text-neutral-500">{t.fn}</span>
              {t.detail && <span className="mt-0.5 text-[12px] leading-[1.45] text-neutral-400">{t.detail}</span>}
            </div>
          </div>
        ))}
      </div>
      {waiting && (
        <div className="flex animate-cl-in flex-col gap-1 rounded-lg bg-accent-900 px-3.5 py-3">
          <span className="flex items-center gap-1.5 text-[13px] text-accent-200">
            <PauseCircleIcon size={15} />
            Workflow suspendido
          </span>
          <span className="text-[12px] leading-normal text-accent-300">
            No consume recursos mientras espera. Sigue cuando alguien responde desde Slack o el panel, aunque pasen días.
          </span>
        </div>
      )}
    </section>
  );
}

export type ApprovalsData = { slackEnabled: boolean; pending: PendingHumanRequest[] };
