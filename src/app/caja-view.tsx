"use client";

import { useEffect, useState } from "react";
import type { Actor } from "@/lib/domain/types";
import type { DayReport } from "@/lib/db/repo";
import { usePoll } from "./assistant/panels";
import { BTN, BTN_DARK } from "./system-shared";
import { BIG, Page } from "./page-ui";
import { ars, send } from "./catalog-view";
import { ChargeDialog, METHOD_LABEL } from "./charge-form";
import { ExpenseDialog } from "./expense-form";
import { EXPENSE_CATEGORIES } from "@/lib/domain/expense-categories";
import { Pill, SECTION_TITLE } from "./ui";

interface ChargeRow {
  id: string;
  kind: "cobro" | "seña";
  appointmentStart: string | null;
  patientName: string | null;
  providerName: string | null;
  total: number;
  method: string;
  note: string;
  status: "paid" | "voided";
  createdAt: string;
  createdByName: string;
  voidReason: string | null;
  lines: { name: string; quantity: number; listPrice: number | null; amount: number }[];
}
interface ExpenseRow {
  id: string;
  date: string;
  category: string;
  description: string;
  amount: number;
  method: string;
  providerName: string | null;
  status: "paid" | "voided";
  createdByName: string;
  voidReason: string | null;
}
interface MonthResult {
  month: string;
  income: number;
  expenses: number;
  net: number;
  byCategory: { category: string; label: string; total: number }[];
}
const CATEGORY_LABEL: Record<string, string> = Object.fromEntries(EXPENSE_CATEGORIES.map((c) => [c.id, c.label]));
const signed = (n: number) => (n < 0 ? `−${ars(-n)}` : ars(n));

interface LinkRow {
  id: string;
  kind: "cobro" | "seña";
  title: string;
  amount: number;
  patientName: string | null;
  payUrl: string | null;
  expiresAt: string;
  createdAt: string;
}
interface Pending {
  appointmentId: string;
  start: string;
  patientName: string;
  providerName: string;
  reason: string;
  expected: number;
  deposits: number;
}

const dayLabel = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}${y === new Date().getFullYear().toString() ? "" : `/${y}`}`;
};

const LIST = "flex flex-col divide-y divide-neutral-800 border-y border-neutral-800";

/**
 * Caja del día. Ingreso = cobro: lo que se cobró hoy (turnos, señas, prácticas sin turno, productos)
 * y los atendidos que todavía no se cobraron. Los totales van al costado.
 */
export function CajaView({ actor }: { actor: Actor }) {
  const [data, refreshReport] = usePoll<{ report: DayReport; closed: boolean; today: string }>("/api/daily-report", 10000);
  const date = data?.report.date;
  const [charges, refreshCharges] = usePoll<{ ok: boolean; charges: ChargeRow[] }>(date ? `/api/charges?from=${date}&to=${date}` : null, 10000);
  const [pending, refreshPending] = usePoll<{ ok: boolean; pending: Pending[] }>("/api/charges/pending", 15000);
  const [links, refreshLinks] = usePoll<{ ok: boolean; links: LinkRow[] }>("/api/payments/links", 15000);
  const [canVoid, setCanVoid] = useState(false);
  // Gastos: los manejan los mismos que anulan cobros (canEditCatalog); el resultado del mes, solo el admin.
  const [expenses, refreshExpenses] = usePoll<{ ok: boolean; expenses: ExpenseRow[] }>(
    canVoid && date ? `/api/expenses?from=${date}&to=${date}` : null,
    30000,
  );
  const isAdmin = Boolean(actor.activeOrg?.canAdmin);
  const [month, refreshMonth] = usePoll<{ ok: boolean; result: MonthResult }>(isAdmin ? "/api/finance/result" : null, 60000);
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [dialog, setDialog] = useState<{ appointmentId?: string; who?: string } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    fetch("/api/catalog", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => setCanVoid(Boolean(d.canEdit)))
      .catch(() => {});
  }, []);

  const done = (m: string) => {
    setMsg(m);
    refreshReport();
    refreshCharges();
    refreshPending();
    refreshLinks();
    refreshExpenses();
    refreshMonth();
  };

  const r = data?.report;
  const scheduled = r?.providers.reduce((a, p) => a + p.stillScheduled, 0) ?? 0;
  const pend = pending?.pending ?? [];
  const toCollect = pend.reduce((a, p) => a + Math.max(p.expected - p.deposits, 0), 0);
  const list = charges?.charges ?? [];
  const openLinks = links?.links ?? [];
  const spent = expenses?.expenses ?? [];
  const spentTotal = spent.filter((e) => e.status === "paid").reduce((n, e) => n + e.amount, 0);
  const byProvider = r?.providers.filter((p) => p.revenue > 0 || p.attendedCount > 0) ?? [];
  const day = date ? new Date(`${date}T12:00:00`).toLocaleDateString("es-AR", { weekday: "long", day: "numeric", month: "long" }).replace(",", "") : "";

  async function closeDay() {
    const warn = pend.length > 0 ? ` Quedan ${pend.length} atendidos sin cobrar.` : "";
    if (!confirm(`¿Cerrar la caja de hoy?${warn} Se guarda el resumen del consultorio y de cada profesional.`)) return;
    setClosing(true);
    const res = await send("/api/daily-report", "POST", {});
    setClosing(false);
    done(res.ok ? "Caja cerrada. El resumen quedó guardado." : (res.error ?? "No se pudo cerrar."));
  }

  return (
    <Page
      title="Caja"
      subtitle={`${day ? `Hoy, ${day} · ` : ""}${actor.role === "medico" ? "Lo tuyo" : "Todo el consultorio"}`}
      flash={msg}
      actions={
        <>
          {data && actor.role === "recepcion" && <Pill>{data.closed ? "Día cerrado" : "Día abierto"}</Pill>}
          {data && actor.role === "recepcion" && (
            <button type="button" className={`${BTN} ${BIG}`} disabled={closing} onClick={closeDay}>
              {data.closed ? "Volver a cerrar" : "Cerrar caja"}
            </button>
          )}
          {canVoid && (
            <button type="button" className={`${BTN} ${BIG}`} onClick={() => setExpenseOpen(true)}>
              Registrar gasto
            </button>
          )}
          <button type="button" className={`${BTN_DARK} ${BIG}`} onClick={() => setDialog({})}>
            Registrar cobro
          </button>
        </>
      }
    >
      {dialog && (
        <ChargeDialog
          appointmentId={dialog.appointmentId}
          who={dialog.who}
          onClose={() => setDialog(null)}
          onDone={(m) => {
            setDialog(null);
            done(m);
          }}
        />
      )}

      {expenseOpen && (
        <ExpenseDialog
          onClose={() => setExpenseOpen(false)}
          onDone={(m) => {
            setExpenseOpen(false);
            done(m);
          }}
        />
      )}

      {!r ? (
        <p className="text-[13px] text-neutral-500">Cargando…</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
            {[
              ["Cobrado hoy", ars(r.clinicRevenue)],
              ["Por cobrar", ars(toCollect)],
              ["Atendidos", String(r.totalAttended)],
              ["Por atender", String(scheduled)],
            ].map(([k, v], i) => (
              <div key={k} className="cl-stagger flex flex-col gap-1 rounded-lg bg-surface px-4 py-3.5 shadow-sm" style={{ "--i": i + 2 } as React.CSSProperties}>
                <span className={SECTION_TITLE}>{k}</span>
                <span className="text-[24px] font-medium tabular-nums tracking-[-.015em]">{v}</span>
              </div>
            ))}
          </div>

          <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_260px]">
            <div className="flex min-w-0 flex-col gap-7">
              <section className="flex flex-col gap-1.5">
                <h3 className={SECTION_TITLE}>Atendidos sin cobrar · {pend.length}</h3>
                {pend.length === 0 ? (
                  <p className="text-[13px] text-neutral-400">No queda nadie sin cobrar.</p>
                ) : (
                  <div className={LIST}>
                    {pend.map((p) => (
                      <div key={p.appointmentId} className="flex flex-wrap items-center gap-3 py-3 text-[13.5px]">
                        <span className="w-12 shrink-0 tabular-nums text-neutral-500">
                          {p.start.slice(0, 10) === date ? p.start.slice(11, 16) : dayLabel(p.start)}
                        </span>
                        <span className="min-w-[140px] flex-1">
                          {p.patientName}
                          <span className="block text-[12.5px] text-neutral-500">
                            {[p.reason, p.providerName, p.deposits > 0 ? `seña ${ars(p.deposits)}` : ""].filter(Boolean).join(" · ")}
                          </span>
                        </span>
                        <span className="tabular-nums">{ars(Math.max(p.expected - p.deposits, 0))}</span>
                        <button type="button" className={BTN_DARK} onClick={() => setDialog({ appointmentId: p.appointmentId, who: `${p.patientName} · ${p.providerName}` })}>
                          Cobrar
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="flex flex-col gap-1.5">
                <h3 className={SECTION_TITLE}>Cobros de hoy · {list.filter((c) => c.status === "paid").length}</h3>
                {list.length === 0 ? (
                  <p className="text-[13px] text-neutral-400">
                    Todavía no se cobró nada hoy. Los turnos se cobran desde Hoy («Atendido y cobrar»); lo que no tiene turno, con «Registrar cobro».
                  </p>
                ) : (
                  <div className={LIST}>
                    {list.map((c) => (
                      <ChargeLineView key={`${c.id}:${c.status}`} c={c} canVoid={canVoid} onDone={done} />
                    ))}
                  </div>
                )}
              </section>

              {canVoid && (
                <section className="flex flex-col gap-1.5">
                  <h3 className={SECTION_TITLE}>Gastos de hoy · {spent.filter((e) => e.status === "paid").length}</h3>
                  {spent.length === 0 ? (
                    <p className="text-[13px] text-neutral-400">
                      No se cargó ningún gasto hoy. Alquiler, insumos, sueldos o servicios: «Registrar gasto».
                    </p>
                  ) : (
                    <div className={LIST}>
                      {spent.map((e) => (
                        <ExpenseLineView key={`${e.id}:${e.status}`} e={e} onDone={done} />
                      ))}
                    </div>
                  )}
                </section>
              )}
            </div>

            <div className="flex flex-col gap-6">
              {canVoid && (
                <Totals
                  title="Resultado de hoy"
                  rows={[
                    ["Cobrado", ars(r.clinicRevenue)],
                    ["Gastos", ars(spentTotal)],
                    ["Neto", signed(r.clinicRevenue - spentTotal)],
                  ]}
                />
              )}
              {month?.result && (
                <Totals
                  title={`Este mes · ${monthLabel(month.result.month)}`}
                  rows={[
                    ["Ingresos", ars(month.result.income)],
                    ["Gastos", ars(month.result.expenses)],
                    ["Resultado", signed(month.result.net)],
                    ...month.result.byCategory.map((c) => [`· ${c.label}`, ars(c.total)]),
                  ]}
                />
              )}
              {r.byMethod.length > 0 && (
                <Totals title="Por medio de pago" rows={r.byMethod.map((m) => [METHOD_LABEL[m.method] ?? m.method, ars(m.total)])} />
              )}
              {(byProvider.length > 0 || r.otherRevenue > 0) && (
                <Totals
                  title="Por profesional"
                  rows={[
                    ...byProvider.map((p) => [p.providerName, ars(p.revenue)]),
                    ...(r.otherRevenue > 0 ? [["Mostrador", ars(r.otherRevenue)]] : []),
                  ]}
                />
              )}
              {openLinks.length > 0 && (
                <section>
                  <h3 className={`${SECTION_TITLE} mb-1`}>Links pendientes</h3>
                  {openLinks.map((l) => (
                    <div key={l.id} className="flex flex-col gap-2 border-b border-neutral-800 py-2.5 text-[13.5px] last:border-b-0">
                      <span className="flex justify-between gap-2">
                        <span className="min-w-0 truncate">{l.patientName ?? l.title}</span>
                        <span className="tabular-nums">{ars(l.amount)}</span>
                      </span>
                      <span className="text-[12px] text-neutral-500">
                        {l.title} · vence {dayLabel(l.expiresAt)} {l.expiresAt.slice(11, 16)}
                      </span>
                      <span className="flex gap-2">
                        {l.payUrl && (
                          <button type="button" className={BTN} onClick={() => navigator.clipboard.writeText(l.payUrl!).then(() => setMsg("Link copiado."))}>
                            Copiar link
                          </button>
                        )}
                        <button
                          type="button"
                          className={BTN}
                          onClick={async () => {
                            if (!confirm("¿Anular este link? Si igual lo pagan, el cobro se registra igual.")) return;
                            const res = await fetch(`/api/payments/links/${l.id}`, { method: "DELETE" }).then((x) => x.json());
                            done(res.ok ? "Link anulado." : (res.error ?? "No se pudo anular."));
                          }}
                        >
                          Anular
                        </button>
                      </span>
                    </div>
                  ))}
                </section>
              )}
            </div>
          </div>
        </>
      )}
    </Page>
  );
}

function Totals({ title, rows }: { title: string; rows: string[][] }) {
  return (
    <section>
      <h3 className={`${SECTION_TITLE} mb-1`}>{title}</h3>
      {rows.map(([k, v]) => (
        <div key={k} className="flex justify-between gap-3 border-b border-neutral-800 py-2.5 text-[13.5px] last:border-b-0">
          <span className="min-w-0 truncate">{k}</span>
          <span className="tabular-nums">{v}</span>
        </div>
      ))}
    </section>
  );
}

function ChargeLineView({ c, canVoid, onDone }: { c: ChargeRow; canVoid: boolean; onDone: (m: string) => void }) {
  const voided = c.status === "voided";
  const what = c.lines.map((l) => `${l.name}${l.quantity > 1 ? ` ×${l.quantity}` : ""}`).join(" + ");
  const discount = c.lines.some((l) => l.listPrice !== null && l.amount !== l.listPrice * l.quantity);
  return (
    <div className={`flex flex-wrap items-center gap-3 py-3 text-[13.5px] ${voided ? "opacity-50" : ""}`}>
      <span className="w-12 shrink-0 tabular-nums text-neutral-500">{c.createdAt.slice(11, 16)}</span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate">
          {c.kind === "seña" && <span className="mr-1.5 text-neutral-400">Seña ·</span>}
          {what}
          {c.patientName && <span className="text-neutral-500"> · {c.patientName}</span>}
        </span>
        <span className="truncate text-[12px] text-neutral-500">
          {[
            METHOD_LABEL[c.method] ?? c.method,
            c.providerName,
            discount ? "precio ajustado" : "",
            c.note,
            voided ? `anulado${c.voidReason ? `: ${c.voidReason}` : ""}` : "",
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </span>
      <span className={`tabular-nums ${voided ? "line-through" : ""}`}>{ars(c.total)}</span>
      {canVoid && !voided && (
        <button
          className={BTN}
          onClick={async () => {
            const reason = prompt("Motivo de la anulación (ej. se cargó dos veces, se devolvió la seña)");
            if (!reason?.trim()) return;
            const r = await send(`/api/charges/${c.id}/void`, "POST", { reason });
            onDone(r.ok ? "Cobro anulado." : r.error ?? "No se pudo anular.");
          }}
        >
          Anular
        </button>
      )}
    </div>
  );
}

const monthLabel = (m: string) => new Date(`${m}-15T12:00:00`).toLocaleDateString("es-AR", { month: "long" });

function ExpenseLineView({ e, onDone }: { e: ExpenseRow; onDone: (m: string) => void }) {
  const voided = e.status === "voided";
  return (
    <div className={`flex flex-wrap items-center gap-3 py-3 text-[13.5px] ${voided ? "opacity-50" : ""}`}>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate">
          {CATEGORY_LABEL[e.category] ?? e.category}
          {e.description && <span className="text-neutral-500"> · {e.description}</span>}
        </span>
        <span className="truncate text-[12px] text-neutral-500">
          {[METHOD_LABEL[e.method] ?? e.method, e.providerName, `cargó ${e.createdByName}`, voided ? `anulado${e.voidReason ? `: ${e.voidReason}` : ""}` : ""]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </span>
      <span className={`tabular-nums ${voided ? "line-through" : ""}`}>−{ars(e.amount)}</span>
      {!voided && (
        <button
          className={BTN}
          onClick={async () => {
            const reason = prompt("Motivo de la anulación (ej. se cargó dos veces, importe equivocado)");
            if (!reason?.trim()) return;
            const res = await send(`/api/expenses/${e.id}/void`, "POST", { reason });
            onDone(res.ok ? "Gasto anulado." : (res.error ?? "No se pudo anular."));
          }}
        >
          Anular
        </button>
      )}
    </div>
  );
}
