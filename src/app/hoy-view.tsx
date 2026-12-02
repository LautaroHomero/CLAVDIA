"use client";

import { useState } from "react";
import type { Actor } from "@/lib/domain/types";
import type { PendingHumanRequest } from "@/lib/approvals/types";
import { type ApprovalsData, usePoll } from "./assistant/panels";
import { BTN_GHOST, BTN_PRIMARY, Elapsed, firstName, greeting, Pulse, SECTION_TITLE } from "./ui";
import { FlowActions, type FlowTarget } from "./flow-actions";

// Pantalla "Hoy": el día a la izquierda, lo que necesita una decisión a la derecha.
// Sin botones por fila; el estado se escribe en texto (monocromo).

type TodayData = {
  label: string;
  org: string;
  items: {
    id: string;
    time: string;
    startedAt?: string | null;
    estimated?: string | null;
    who: string;
    status: string;
    tone: "done" | "live" | "late" | "idle" | "wait";
    flow: string;
    arrivedAt?: string | null;
    actions: FlowTarget[];
  }[];
};

type AgendaEntry = {
  appointmentId: string;
  patientName: string;
  reason: string;
  scheduled: string;
  estimated: string;
  delayMinutes: number;
  /** Instante real (UTC ISO) en que empezó la consulta. */
  startedAt?: string;
  /** Desde cuándo está en la sala de espera (UTC ISO). */
  waitingSince?: string;
};

type MedicoAgenda = {
  role: "medico";
  clock: string;
  running: "en horario" | "atrasada" | "adelantada";
  offsetMinutes: number;
  inAttention: AgendaEntry | null;
  next: AgendaEntry | null;
  upcoming: AgendaEntry[];
  briefing: string | null;
};

export function HoyView({
  actor,
  approvals,
  refreshApprovals,
  onOpenConsulta,
}: {
  actor: Actor;
  approvals: ApprovalsData | null;
  refreshApprovals: () => void;
  onOpenConsulta: (appointmentId: string) => void;
}) {
  return actor.role === "medico" ? (
    <MedicoHoy actor={actor} approvals={approvals} refresh={refreshApprovals} onOpenConsulta={onOpenConsulta} />
  ) : (
    <RecepcionHoy actor={actor} approvals={approvals} refresh={refreshApprovals} />
  );
}

// ---------------------------------------------------------------------------
// Recepción
// ---------------------------------------------------------------------------

function RecepcionHoy({
  actor,
  approvals,
  refresh,
}: {
  actor: Actor;
  approvals: ApprovalsData | null;
  refresh: () => void;
}) {
  const [today, reloadToday] = usePoll<TodayData>("/api/today", 6000);
  const [flowError, setFlowError] = useState("");
  const items = today?.items ?? [];
  const waiting = items.filter((i) => i.flow === "waiting").length;
  const doctors = new Set(items.map((i) => i.who.split(" · ")[1]).filter(Boolean));
  const pending = approvals?.pending ?? [];

  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[minmax(0,1fr)_400px] lg:overflow-hidden">
      <section className="flex flex-col px-6 py-7 sm:px-10 lg:min-h-0 lg:overflow-y-auto">
        <h1 className="font-display text-[26px] font-medium tracking-[-.01em]" suppressHydrationWarning>
          {greeting()}, {firstName(actor.name)}
        </h1>
        <p className="mt-1.5 text-[14px] text-neutral-400">
          {items.length === 0
            ? "Hoy no hay turnos cargados. ¿Querés agendar algo?"
            : `Hoy hay ${items.length} turno${items.length === 1 ? "" : "s"}${
                doctors.size > 0 ? ` con ${doctors.size} profesional${doctors.size === 1 ? "" : "es"}` : ""
              }.${waiting > 0 ? ` ${waiting} en sala de espera.` : ""} Marcá quién llegó, pasa a consulta o se fue.`}
          {today?.label && <span className="capitalize"> · {today.label}</span>}
        </p>
        {flowError && (
          <p role="alert" className="mt-3 text-[13px] text-neutral-200">
            {flowError}
          </p>
        )}
        <div className="mt-6 flex flex-col">
          {!today && <span className="text-[13px] text-neutral-500">Cargando…</span>}
          {today && items.length === 0 && <span className="text-[13.5px] text-neutral-400">No hay turnos hoy.</span>}
          {items.map((it, idx) => {
            const [who, doc] = it.who.split(" · ");
            return (
              <div
                key={it.id}
                className={`cl-row cl-stagger grid grid-cols-[56px_minmax(0,1fr)] items-baseline gap-x-4 border-b border-neutral-800 py-3.5 ${
                  it.actions.length > 0 ? "sm:grid-cols-[56px_minmax(0,1fr)_auto_auto]" : "sm:grid-cols-[56px_minmax(0,1fr)_auto]"
                } ${
                  it.tone === "live" ? "-mx-3 rounded-lg bg-surface px-3" : ""
                }`}
                style={{ "--i": Math.min(idx, 12) + 2 } as React.CSSProperties}
              >
                <span className="flex flex-col tabular-nums text-[14px] text-neutral-400">
                  <span className={it.estimated ? "line-through opacity-60" : ""}>{it.time}</span>
                  {it.estimated && <span className="font-medium text-fg">~{it.estimated}</span>}
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className={`truncate text-[15px] ${it.tone === "done" ? "text-neutral-500" : ""}`}>{who}</span>
                  {doc && <span className="truncate text-[12.5px] text-neutral-500">{doc}</span>}
                </span>
                <span className={`col-start-2 mt-1 text-[12.5px] leading-snug sm:col-start-3 sm:mt-0 sm:max-w-[15rem] sm:text-right ${it.tone === "live" ? "text-fg" : "text-neutral-400"}`}>
                  {it.tone === "live" && it.startedAt ? (
                    <span className="inline-flex items-center gap-2">
                      <Pulse />
                      <span>
                        En consulta · <Elapsed startedAt={it.startedAt} />
                      </span>
                    </span>
                  ) : it.tone === "wait" ? (
                    <span className="font-medium text-fg">
                      En sala de espera · <Elapsed startedAt={it.arrivedAt} prefix="hace " zero="recién llegó" />
                    </span>
                  ) : it.status === "—" ? (
                    ""
                  ) : (
                    it.status
                  )}
                </span>
                {it.actions.length > 0 && (
                  <div className="col-span-2 mt-2.5 flex justify-end sm:col-span-1 sm:col-start-4 sm:row-start-1 sm:mt-0 sm:self-center">
                    <FlowActions
                      id={it.id}
                      who={who}
                      flow={it.flow}
                      actions={it.actions}
                      onDone={(err) => {
                        setFlowError(err ?? "");
                        reloadToday();
                      }}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <aside className="flex flex-col gap-3 border-t border-neutral-800 px-6 py-7 lg:min-h-0 lg:overflow-y-auto lg:border-l lg:border-t-0">
        <h2 className="flex items-center justify-between text-[11px] font-normal uppercase tracking-[.08em] text-neutral-500">
          Para aprobar
          {pending.length > 0 && <span className="text-[13px] tabular-nums text-neutral-400">{pending.length}</span>}
        </h2>
        {pending.length === 0 && (
          <p className="text-[13.5px] leading-normal text-neutral-400">
            Nada pendiente. Cuando Klavdia necesite una decisión o una aclaración aparece acá
            {approvals?.slackEnabled ? " y en Slack" : ""}.
          </p>
        )}
        {pending.map((req) => (
          <AttentionCard key={req.token} req={req} onResolved={refresh} />
        ))}
      </aside>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Médico
// ---------------------------------------------------------------------------

function MedicoHoy({
  actor,
  approvals,
  refresh,
  onOpenConsulta,
}: {
  actor: Actor;
  approvals: ApprovalsData | null;
  refresh: () => void;
  onOpenConsulta: (appointmentId: string) => void;
}) {
  const [data] = usePoll<MedicoAgenda | { role: string }>("/api/agenda", 4000);
  const a = data && data.role === "medico" ? (data as MedicoAgenda) : null;
  const pending = approvals?.pending ?? [];
  const current = a?.inAttention ?? a?.next ?? null;
  const late = a && a.running === "atrasada" ? a.offsetMinutes : 0;

  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[minmax(0,1fr)_400px] lg:overflow-hidden">
      <section className="flex flex-col px-6 py-7 sm:px-10 lg:min-h-0 lg:overflow-y-auto">
        <h1 className="font-display text-[26px] font-medium leading-tight tracking-[-.01em]" suppressHydrationWarning>
          {a?.inAttention
            ? `${firstName(actor.name)}, estás atendiendo a ${a.inAttention.patientName}`
            : a?.next
              ? `${greeting()}, ${firstName(actor.name)}. ¿Con quién querés arrancar?`
              : `${greeting()}, ${firstName(actor.name)}`}
        </h1>
        {a && (
          <p className="mt-2 text-[13px] text-neutral-400">
            {late >= 5
              ? `Vas ${late} min atrasado · ya les avisamos a los pacientes`
              : a.running === "adelantada"
                ? `Vas ${Math.abs(a.offsetMinutes)} min adelantado`
                : "Vas en horario"}
          </p>
        )}
        {!a && <p className="text-[13px] text-neutral-500">Cargando…</p>}

        {a && !current && (
          <p className="mt-6 text-[15px] text-neutral-300">No quedan pacientes en tu agenda de hoy. ¡Buen trabajo!</p>
        )}

        {a && current && (
          <div className="mt-5 flex max-w-[640px] flex-col gap-4 rounded-2xl bg-surface p-6 shadow-sm">
            <span className="text-[12px] text-neutral-400">
              {a.inAttention ? (
                <>
                  En consulta
                  {current.startedAt ? (
                    <>
                      {" "}
                      desde las{" "}
                      {new Date(current.startedAt).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" })} ·{" "}
                      <Elapsed startedAt={current.startedAt} />
                    </>
                  ) : (
                    ` desde las ${current.scheduled}`
                  )}
                </>
              ) : current.waitingSince ? (
                <>
                  En sala de espera · <Elapsed startedAt={current.waitingSince} prefix="hace " zero="recién llegó" />
                </>
              ) : (
                `Próximo · ${current.scheduled}`
              )}
              {!a.inAttention && current.estimated !== current.scheduled ? ` → ~${current.estimated}` : ""}
            </span>
            <h2 className="font-display text-[28px] font-medium leading-tight tracking-[-.01em]">
              {current.patientName}
            </h2>
            <p className="text-[14px] text-neutral-300">{current.reason}</p>
            {a.briefing && <p className="text-[13.5px] leading-[1.55] text-neutral-400">{a.briefing}</p>}
            <div className="mt-1 flex flex-col gap-2 sm:flex-row sm:items-center">
              <button
                onClick={() => onOpenConsulta(current.appointmentId)}
                className={`${BTN_PRIMARY} h-12 px-6 text-[15px]`}
              >
                {a.inAttention ? "Terminar consulta" : "Iniciar consulta"}
              </button>
            </div>
            <p className="text-[12.5px] text-neutral-500">Se abre el registro de voz: Klavdia transcribe y redacta la nota mientras hablás.</p>
          </div>
        )}

        {a && (a.inAttention ? [a.next, ...a.upcoming] : a.upcoming).filter(Boolean).length > 0 && (
          <div className="mt-8 flex max-w-[640px] flex-col gap-2">
            <h2 className={SECTION_TITLE}>Después</h2>
            {(a.inAttention ? [a.next, ...a.upcoming] : a.upcoming).filter(Boolean).map((e) => (
              <div key={e!.appointmentId} className="flex items-baseline gap-4 border-b border-neutral-800 py-2.5 text-[14px]">
                <span className="w-24 tabular-nums text-neutral-400">
                  <span className={e!.delayMinutes >= 5 ? "line-through opacity-60" : ""}>{e!.scheduled}</span>
                  {e!.delayMinutes >= 5 && <span className="ml-1.5 font-medium text-fg">~{e!.estimated}</span>}
                </span>
                <span>{e!.patientName}</span>
                {e!.waitingSince && (
                  <span className="ml-auto text-[12.5px] font-medium text-fg">
                    En sala de espera · <Elapsed startedAt={e!.waitingSince} prefix="hace " zero="recién llegó" />
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      <aside className="flex flex-col gap-3 border-t border-neutral-800 px-6 py-7 lg:min-h-0 lg:overflow-y-auto lg:border-l lg:border-t-0">
        <h2 className="flex items-center justify-between text-[11px] font-normal uppercase tracking-[.08em] text-neutral-500">
          Para aprobar
          {pending.length > 0 && <span className="text-[13px] tabular-nums text-neutral-400">{pending.length}</span>}
        </h2>
        {pending.length === 0 && <p className="text-[13.5px] text-neutral-400">Nada pendiente.</p>}
        {pending.map((req) => (
          <AttentionCard key={req.token} req={req} onResolved={refresh} />
        ))}
      </aside>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tarjeta de decisión: Aprobar es un toque; la nota solo al rechazar.
// ---------------------------------------------------------------------------

function ago(iso: string): string {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (Number.isNaN(min)) return "";
  if (min < 1) return "ahora";
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  return h < 24 ? `hace ${h} h` : `hace ${Math.round(h / 24)} d`;
}

function AttentionCard({ req, onResolved }: { req: PendingHumanRequest; onResolved: () => void }) {
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const [answer, setAnswer] = useState("");
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function send(body: Record<string, unknown>) {
    setSending(true);
    setErr(null);
    try {
      const r = await fetch("/api/approvals", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: req.token, ...body }),
      });
      if (!r.ok) setErr(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "No se pudo enviar.");
      onResolved();
    } finally {
      setSending(false);
    }
  }

  const field =
    "w-full rounded-md border border-neutral-800 bg-transparent px-3 py-2 text-[13px] outline-none focus:border-fg";
  const meta = [req.requestedBy, req.createdAt ? ago(req.createdAt) : ""].filter(Boolean).join(" · ");

  return (
    <div className="animate-cl-in flex flex-col gap-2.5 rounded-xl bg-surface p-4 shadow-sm">
      <span className="text-[11px] uppercase tracking-[.08em] text-neutral-500">
        {req.action}
        {meta ? ` · ${meta}` : ""}
      </span>
      {req.kind === "input" && req.question && <p className="text-[14.5px] font-medium leading-snug">{req.question}</p>}
      <p className="whitespace-pre-wrap text-[13.5px] leading-[1.5] text-neutral-300">{req.summary}</p>
      {req.patientName && <span className="text-[12.5px] text-neutral-500">Paciente · {req.patientName}</span>}

      {req.kind === "approval" ? (
        rejecting ? (
          <div className="flex flex-col gap-2">
            <input
              autoFocus
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Motivo (opcional)"
              className={field}
            />
            <div className="flex gap-2">
              <button disabled={sending} onClick={() => setRejecting(false)} className={`${BTN_GHOST} h-9 flex-1`}>
                Volver
              </button>
              <button
                disabled={sending}
                onClick={() => send({ approved: false, note: note || undefined })}
                className={`${BTN_PRIMARY} h-9 flex-1`}
              >
                Confirmar rechazo
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <button disabled={sending} onClick={() => setRejecting(true)} className={`${BTN_GHOST} h-10`}>
              Rechazar
            </button>
            <button disabled={sending} onClick={() => send({ approved: true })} className={`${BTN_PRIMARY} h-10`}>
              Aprobar
            </button>
          </div>
        )
      ) : (
        <div className="flex flex-col gap-2">
          <textarea
            value={answer}
            onChange={(e) => setAnswer(e.target.value)}
            placeholder="Tu respuesta…"
            rows={2}
            className={field}
          />
          <button
            disabled={sending || !answer.trim()}
            onClick={() => send({ answer })}
            className={`${BTN_PRIMARY} h-10`}
          >
            Responder
          </button>
        </div>
      )}
      {err && <span className="text-[12px] text-neutral-300">{err}</span>}
    </div>
  );
}
