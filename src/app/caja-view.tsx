"use client";

import type { Actor } from "@/lib/domain/types";
import type { DayReport } from "@/lib/db/repo";
import { usePoll } from "./assistant/panels";
import { Pill, SECTION_TITLE } from "./ui";

const ars = (n: number) => `$${n.toLocaleString("es-AR")}`;

/** Caja del día: lectura. El cierre (con publicación en Slack) se pide al asistente. */
export function CajaView({ actor }: { actor: Actor }) {
  const [data] = usePoll<{ report: DayReport; closed: boolean; today: string }>("/api/daily-report", 10000);
  const r = data?.report;
  const pending = r?.providers.reduce((a, p) => a + p.stillScheduled, 0) ?? 0;
  const cancelled = r?.providers.reduce((a, p) => a + p.cancelledCount, 0) ?? 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex shrink-0 items-end gap-3.5 px-7 pb-2 pt-7 sm:px-10">
        <div className="flex flex-col">
          <h2 className="font-display text-[26px] font-medium leading-tight tracking-[-.01em]">Caja</h2>
          <span className="mt-1.5 text-[14px] text-neutral-400">
            {actor.role === "medico" ? "Lo tuyo" : "Todo el consultorio"} · {actor.activeOrg?.name}
          </span>
        </div>
        <span className="flex-1" />
        {data && <Pill>{data.closed ? "Día cerrado" : "Día abierto"}</Pill>}
      </header>
      <div className="flex-1 overflow-y-auto px-7 py-6 sm:px-10">
        {!r ? (
          <p className="text-[13px] text-neutral-500">Cargando…</p>
        ) : (
          <div className="flex max-w-[860px] flex-col gap-7">
            <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
              {[
                ["Recaudado", ars(r.clinicRevenue)],
                ["Atendidos", String(r.totalAttended)],
                ["Pendientes", String(pending)],
                ["Cancelados", String(cancelled)],
              ].map(([k, v], i) => (
                <div key={k} className="cl-stagger flex flex-col gap-1 rounded-lg bg-surface px-4 py-3.5 shadow-sm" style={{ "--i": i + 2 } as React.CSSProperties}>
                  <span className={SECTION_TITLE}>{k}</span>
                  <span className="text-[24px] font-medium tabular-nums tracking-[-.015em]">{v}</span>
                </div>
              ))}
            </div>
            {r.providers.map((p) => (
              <section key={p.providerId} className="flex flex-col gap-2.5">
                <h3 className={`${SECTION_TITLE} flex justify-between`}>
                  <span>
                    {p.providerName} · {p.specialty}
                  </span>
                  <span className="normal-case tracking-normal">{ars(p.revenue)}</span>
                </h3>
                {p.attended.length === 0 ? (
                  <p className="text-[13px] text-neutral-400">Sin atenciones cobradas todavía.</p>
                ) : (
                  <div className="grid grid-cols-[52px_1fr_auto] gap-x-3 gap-y-1.5 text-[13px]">
                    {p.attended.map((a, i) => (
                      <div key={i} className="contents">
                        <span className="tabular-nums text-neutral-500">{a.time}</span>
                        <span className="truncate">
                          {a.patient} <span className="text-neutral-500">· {a.reason}</span>
                        </span>
                        <span className="tabular-nums text-neutral-300">{ars(a.price)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            ))}
            {actor.role === "recepcion" && !data?.closed && (
              <p className="text-[13px] leading-normal text-neutral-400">
                Para cerrar el día y publicar el resumen en Slack, pedíselo al Asistente: «cerrá la caja de hoy».
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
