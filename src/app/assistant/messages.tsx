"use client";

import { useState } from "react";
import {
  CheckCircleIcon,
  CheckIcon,
  LightningIcon,
  QuestionIcon,
  SealCheckIcon,
  WarningIcon,
  XCircleIcon,
} from "@phosphor-icons/react";
import type { PatientBriefing } from "@/lib/domain/briefing";
import { BTN_GHOST, BTN_PRIMARY, Caret, Pulse, Spinner } from "../ui";

/*
 * Todo lo que se dibuja en el hilo sale de `chat.messages[].parts` (useChat):
 * texto, tool-calls (input-available → output-available) y los dos hooks
 * human-in-the-loop, que se muestran como tarjetas accionables. Los botones de
 * las tarjetas van directo a POST /api/approvals (no pasan por el modelo).
 */

export type Part = { type: string; [k: string]: unknown };
export type UIMsg = { id: string; role: string; parts: unknown[]; metadata?: unknown };

export const TOOL_LABELS: Record<string, string> = {
  getClinicInfo: "Datos del consultorio",
  listOrganizations: "Consultorios disponibles",
  joinOrganization: "Sumándose al consultorio",
  findPatient: "Buscando al paciente",
  getPatientBriefing: "Resumen del paciente",
  listMyAgenda: "Revisando la agenda",
  listPendingApprovals: "Bandeja de aprobaciones",
  listAvailableSlots: "Buscando turnos libres",
  scheduleAppointment: "Agendando turno",
  cancelAppointment: "Cancelando turno",
  rescheduleAppointment: "Reprogramando turno",
  createPrescriptionRenewal: "Registrando receta",
  sendPatientMessage: "Avisando al paciente",
  refundInvoice: "Reembolso",
  registerPatient: "Alta de paciente",
  registerProfessional: "Alta en el equipo",
  getNextPatient: "Próximo paciente",
  startAttention: "Iniciando atención",
  finishAttention: "Cerrando atención",
  warnDelay: "Avisando demora",
  markAttended: "Marcando atendido",
  markNoShow: "Marcando ausente",
  getProviderSchedule: "Horario de trabajo",
  setProviderSchedule: "Abriendo agenda",
  listPrices: "Precios",
  setConsultationFee: "Actualizando precio",
  addPriceItem: "Agregando práctica",
  getDailyReport: "Resumen del día",
  closeDay: "Cierre de caja",
  getMyVisitStatus: "Revisando tu turno",
  changeMyVisitTime: "Avisando al consultorio",
  requestHumanApproval: "Pedido de aprobación",
  askHumanInput: "Consulta a una persona",
};

export const isToolPart = (p: Part) => p.type === "dynamic-tool" || p.type.startsWith("tool-");
export const toolNameOf = (p: Part) =>
  p.type === "dynamic-tool" ? String((p as { toolName?: string }).toolName ?? "tool") : p.type.slice(5);
export const toolState = (p: Part) => String((p as { state?: string }).state ?? "");
export const toolDone = (p: Part) => toolState(p) === "output-available" || toolState(p) === "output-error";
const outputOf = (p: Part) => (p as { output?: unknown }).output as Record<string, unknown> | undefined;
const inputOf = (p: Part) => ((p as { input?: unknown }).input ?? {}) as Record<string, unknown>;
const callIdOf = (p: Part) => String((p as { toolCallId?: string }).toolCallId ?? "");

/** "· detalle" que acompaña a una tool terminada. */
export function toolDetail(name: string, out: Record<string, unknown> | undefined): string {
  if (!out) return "";
  if (out.ok === false && typeof out.error === "string") return out.error;
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  switch (name) {
    case "findPatient":
      return plural(Number(out.count ?? 0), "coincidencia", "coincidencias");
    case "getPatientBriefing": {
      const d = (out as unknown as PatientBriefing).data;
      if (!d) return "";
      const chronic = d.medications.filter((m) => m.chronic).length;
      return `${d.age} años · ${d.coverage}${chronic ? ` · ${plural(chronic, "medicación crónica", "medicaciones crónicas")}` : ""}`;
    }
    case "scheduleAppointment":
    case "rescheduleAppointment":
      return [out.start, out.provider].filter(Boolean).join(" · ");
    case "cancelAppointment":
      return "Horario liberado";
    case "createPrescriptionRenewal":
      return out.prescriptionRequestId ? `Receta ${out.prescriptionRequestId}` : "";
    case "sendPatientMessage":
      return "Mensaje enviado";
    default:
      return "";
  }
}

/** La ficha que se muestra en "Paciente en contexto": el último briefing del hilo. */
export function latestBriefing(messages: UIMsg[]): PatientBriefing | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const parts = messages[i].parts as Part[];
    for (let j = parts.length - 1; j >= 0; j--) {
      const p = parts[j];
      if (!isToolPart(p) || toolState(p) !== "output-available") continue;
      const name = toolNameOf(p);
      const out = outputOf(p);
      if (name === "getPatientBriefing" && (out as unknown as PatientBriefing)?.data)
        return out as unknown as PatientBriefing;
      if (name === "findPatient" && (out?.briefing as PatientBriefing | undefined)?.data)
        return out!.briefing as PatientBriefing;
    }
  }
  return null;
}

export interface ChatRequest {
  token: string;
  title: string;
  status: "pending" | "approved" | "rejected";
  by?: string;
}

/** Pedidos de aprobación lanzados en esta conversación. */
export function chatRequests(messages: UIMsg[]): ChatRequest[] {
  const out: ChatRequest[] = [];
  for (const m of messages) {
    for (const p of m.parts as Part[]) {
      if (!isToolPart(p) || toolNameOf(p) !== "requestHumanApproval") continue;
      const res = outputOf(p);
      out.push({
        token: callIdOf(p),
        title: String(inputOf(p).action ?? "Pedido de aprobación"),
        status: !res ? "pending" : res.approved ? "approved" : "rejected",
        by: typeof res?.respondedBy === "string" ? cleanBy(res.respondedBy) : undefined,
      });
    }
  }
  return out;
}

/** "Dr. Martín Sosa (medico)" → "Dr. Martín Sosa". */
export const cleanBy = (s: string) => s.replace(/\s*\((medico|recepcion|paciente)\)\s*$/, "");

// ---------------------------------------------------------------------------
// Recorrido del workflow (1b): las mismas parts mapeadas a nodos.
// ---------------------------------------------------------------------------

export interface TraceNode {
  label: string;
  fn: string;
  st: "run" | "done" | "wait";
  detail?: string;
}

export function buildTrace(messages: UIMsg[], status: string): TraceNode[] {
  const lastUser = messages.findLastIndex((m) => m.role === "user");
  if (lastUser < 0) return [];
  const live = status === "submitted" || status === "streaming";
  const nodes: TraceNode[] = [{ label: "Mensaje recibido", fn: "secretaryWorkflow · start", st: "done" }];
  const turn = messages.slice(lastUser + 1);
  const parts = turn.flatMap((m) => m.parts as Part[]);
  parts.forEach((p, i) => {
    const isLast = i === parts.length - 1;
    if (p.type === "step-start") {
      nodes.push({ label: "Razonando", fn: "model · step", st: live && isLast ? "run" : "done" });
    } else if (isToolPart(p)) {
      const name = toolNameOf(p);
      const done = toolDone(p);
      const out = outputOf(p);
      if (name === "requestHumanApproval") {
        nodes.push({
          label: "Pedido de aprobación",
          fn: "requestHumanApproval · hook",
          st: done ? "done" : "wait",
          detail: done
            ? `${out?.approved ? "Aprobado" : "Rechazado"}${out?.respondedBy ? ` · ${cleanBy(String(out.respondedBy))}` : ""}`
            : "Notificado por Slack y el panel",
        });
      } else if (name === "askHumanInput") {
        nodes.push({
          label: "Consulta a una persona",
          fn: "askHumanInput · hook",
          st: done ? "done" : "wait",
          detail: done ? `Respuesta: ${String(out?.answer ?? "")}` : "Esperando una respuesta",
        });
      } else {
        nodes.push({
          label: TOOL_LABELS[name] ?? name,
          fn: name,
          st: done ? "done" : "run",
          detail: done ? toolDetail(name, out) : undefined,
        });
      }
    } else if (p.type === "text" && String((p as { text?: string }).text ?? "").trim()) {
      const writing = live && isLast;
      nodes.push({ label: writing ? "Escribiendo respuesta" : "Respuesta enviada", fn: "stream", st: writing ? "run" : "done" });
    }
  });
  if (status === "submitted" && nodes.length === 1) nodes.push({ label: "Razonando", fn: "model · step", st: "run" });
  return nodes;
}

// ---------------------------------------------------------------------------
// Markdown mínimo para las respuestas del agente
// ---------------------------------------------------------------------------

function renderInline(text: string, keyBase: string) {
  return text.split(/(\*\*[^*]+\*\*|\*[^*\n]+\*)/g).map((p, i) => {
    const key = `${keyBase}-${i}`;
    if (/^\*\*[^*]+\*\*$/.test(p))
      return (
        <strong key={key} className="font-semibold text-neutral-100">
          {p.slice(2, -2)}
        </strong>
      );
    if (/^\*[^*\n]+\*$/.test(p))
      return (
        <em key={key} className="italic">
          {p.slice(1, -1)}
        </em>
      );
    return <span key={key}>{p}</span>;
  });
}

export function Markdown({ text, caret = false }: { text: string; caret?: boolean }) {
  const blocks: React.ReactNode[] = [];
  let list: string[] = [];
  const flush = (k: string) => {
    if (!list.length) return;
    blocks.push(
      <ul key={`${k}-ul`} className="my-1 list-disc space-y-0.5 pl-5 marker:text-neutral-600">
        {list.map((li, i) => (
          <li key={i}>{renderInline(li, `${k}-${i}`)}</li>
        ))}
      </ul>,
    );
    list = [];
  };
  text.split("\n").forEach((raw, i) => {
    const line = raw.trimEnd();
    const k = `l${i}`;
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      flush(k);
      blocks.push(<hr key={k} className="my-2.5 border-neutral-800" />);
    } else if (/^#{1,4}\s+/.test(line)) {
      flush(k);
      blocks.push(
        <p key={k} className="mb-0.5 mt-2 font-medium text-neutral-100">
          {renderInline(line.replace(/^#{1,4}\s+/, ""), k)}
        </p>,
      );
    } else if (/^\s*[-*]\s+/.test(line)) {
      list.push(line.replace(/^\s*[-*]\s+/, ""));
    } else if (/^>\s?/.test(line)) {
      flush(k);
      blocks.push(
        <blockquote key={k} className="my-1 border-l-2 border-neutral-700 pl-3 text-neutral-300">
          {renderInline(line.replace(/^>\s?/, ""), k)}
        </blockquote>,
      );
    } else if (line.trim() === "") {
      flush(k);
    } else {
      flush(k);
      blocks.push(<p key={k}>{renderInline(line, k)}</p>);
    }
  });
  flush("end");
  if (caret) blocks.push(<Caret key="caret" />);
  return <div className="space-y-1.5 [&>p:last-of-type]:inline">{blocks}</div>;
}

// ---------------------------------------------------------------------------
// Piezas del hilo
// ---------------------------------------------------------------------------

export type Variant = "cabina" | "movil";

function AgentAvatar() {
  return (
    <span className="mt-0.5 flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full border border-accent">
      <span className="h-1.5 w-1.5 rounded-full bg-accent" />
    </span>
  );
}

export function UserBubble({ text, variant }: { text: string; variant: Variant }) {
  return (
    <div className="flex animate-cl-in justify-end">
      {variant === "movil" ? (
        <div className="max-w-[82%] whitespace-pre-wrap rounded-[18px_18px_6px_18px] bg-accent-900 px-3.5 py-2.5 text-[14.5px] leading-[1.45] text-accent-100">
          {text}
        </div>
      ) : (
        <div className="max-w-[78%] whitespace-pre-wrap rounded-lg border border-neutral-800 bg-surface px-[13px] py-[9px] text-[14px] leading-normal">
          {text}
        </div>
      )}
    </div>
  );
}

export function AgentText({ text, streaming, variant }: { text: string; streaming: boolean; variant: Variant }) {
  if (variant === "movil") {
    return (
      <div className="max-w-[90%] animate-cl-in rounded-[18px_18px_18px_6px] bg-surface px-3.5 py-2.5 text-[14.5px] leading-normal text-neutral-200">
        <Markdown text={text} caret={streaming} />
      </div>
    );
  }
  return (
    <div className="flex animate-cl-in items-start gap-2.5">
      <AgentAvatar />
      <div className="min-w-0 text-[14px] leading-[1.62] text-neutral-200 [text-wrap:pretty]">
        <Markdown text={text} caret={streaming} />
      </div>
    </div>
  );
}

export function ToolLine({ part, variant }: { part: Part; variant: Variant }) {
  const name = toolNameOf(part);
  const done = toolDone(part);
  const label = TOOL_LABELS[name] ?? name;
  const detail = done ? toolDetail(name, outputOf(part)) : "";
  const failed = toolState(part) === "output-error" || outputOf(part)?.ok === false;
  if (variant === "movil") {
    return (
      <div className="flex animate-cl-in items-center gap-[7px] px-1.5 text-[12.5px] text-neutral-400">
        {done ? <CheckIcon size={13} className="text-accent" /> : <Spinner />}
        {label}
      </div>
    );
  }
  return (
    <div className="ml-8 flex animate-cl-in items-center gap-2 text-[12.5px] text-neutral-400">
      <span className="flex w-3.5 justify-center">
        {!done ? (
          <Spinner />
        ) : failed ? (
          <WarningIcon size={13} className="text-neutral-400" />
        ) : (
          <CheckIcon size={13} className="text-accent" />
        )}
      </span>
      <span className="text-neutral-300">{label}</span>
      <span className="font-mono text-[11px] text-neutral-500">{name}</span>
      {detail && <span className="truncate">· {detail}</span>}
    </div>
  );
}

const RISK_LABEL: Record<string, string> = { bajo: "Riesgo bajo", medio: "Riesgo medio", alto: "Riesgo alto" };

async function respond(token: string, body: Record<string, unknown>) {
  const r = await fetch("/api/approvals", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token, ...body }),
  });
  if (!r.ok) {
    const j = (await r.json().catch(() => ({}))) as { error?: string };
    throw new Error(j.error ?? "No se pudo enviar la respuesta.");
  }
}

/** Tarjeta de `requestHumanApproval`. `actionable` = el usuario puede resolverla desde acá. */
export function ApprovalCard({
  part,
  actionable,
  variant,
}: {
  part: Part;
  actionable: boolean;
  variant: Variant;
}) {
  const input = inputOf(part);
  const out = outputOf(part);
  const token = callIdOf(part);
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const pending = !out;
  const approved = Boolean(out?.approved);
  const by = typeof out?.respondedBy === "string" ? cleanBy(out.respondedBy) : "el equipo";
  const title = String(input.action ?? "Pedido de aprobación");

  async function decide(ok: boolean) {
    setSending(true);
    setErr(null);
    try {
      await respond(token, { approved: ok, note: note.trim() || undefined });
    } catch (e) {
      setErr((e as Error).message);
      setSending(false);
    }
  }

  if (variant === "movil") {
    return (
      <div className="flex animate-cl-in flex-col gap-1.5 rounded-2xl border border-accent-800 px-3.5 py-3">
        <span className="text-[14px] font-medium">{title}</span>
        {pending ? (
          <span className="flex items-center gap-2 text-[12.5px] text-neutral-300">
            <Pulse />
            En revisión · el equipo del consultorio
          </span>
        ) : (
          <span className="flex animate-cl-in items-center gap-2 text-[12.5px] text-accent-200">
            {approved ? (
              <CheckCircleIcon weight="fill" size={15} className="text-accent" />
            ) : (
              <XCircleIcon weight="fill" size={15} className="text-neutral-400" />
            )}
            {approved ? "Aprobada" : "No aprobada"} por {by}
          </span>
        )}
      </div>
    );
  }

  return (
    <div className="ml-8 max-w-[580px] animate-cl-in overflow-hidden rounded-lg border border-accent-800 bg-surface light:rounded-[14px] light:border-transparent">
      <div className="flex flex-col gap-2 px-4 py-3.5">
        <div className="flex items-center gap-2 text-[12px] text-accent-300">
          <SealCheckIcon size={14} />
          Pedido de aprobación
          <span className="font-mono text-[11px] text-neutral-500">requestHumanApproval</span>
          <span className="flex-1" />
          {typeof input.riskLevel === "string" && (
            <span className="rounded-pill bg-accent-900 px-2 py-0.5 text-[11px] text-accent-200">
              {RISK_LABEL[input.riskLevel] ?? input.riskLevel}
            </span>
          )}
        </div>
        <div className="text-[16px] font-medium">{title}</div>
        {typeof input.summary === "string" && (
          <div className="whitespace-pre-wrap text-[13px] leading-normal text-neutral-300">{input.summary}</div>
        )}
        <div className="mt-0.5 flex flex-wrap gap-x-6 gap-y-1 text-[12px] text-neutral-400">
          {typeof input.patientName === "string" && (
            <span>
              Paciente <span className="text-neutral-200">{input.patientName}</span>
            </span>
          )}
          <span>
            Canal <span className="text-neutral-200">Slack + panel</span>
          </span>
        </div>
      </div>
      {pending ? (
        <div className="flex flex-col gap-2 border-t border-neutral-800 bg-bg px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <Pulse />
            <span className="text-[12.5px] text-neutral-300">Flujo en pausa · esperando aprobación</span>
            <span className="flex-1" />
            {actionable && (
              <>
                <button disabled={sending} onClick={() => decide(false)} className={`${BTN_GHOST} h-[30px]`}>
                  Rechazar
                </button>
                <button disabled={sending} onClick={() => decide(true)} className={`${BTN_PRIMARY} h-[30px] px-3`}>
                  <CheckIcon size={14} />
                  Aprobar
                </button>
              </>
            )}
          </div>
          {actionable && (
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Nota para el agente (opcional)"
              className="h-8 rounded-md border border-neutral-800 bg-transparent px-2.5 text-[12.5px] outline-none focus:border-accent-700"
            />
          )}
          {err && <span className="text-[12px] text-neutral-300">{err}</span>}
        </div>
      ) : (
        <div className="flex animate-cl-in items-center gap-2.5 border-t border-neutral-800 bg-bg px-4 py-2.5 text-[12.5px]">
          {approved ? (
            <CheckCircleIcon weight="fill" size={16} className="shrink-0 text-accent" />
          ) : (
            <XCircleIcon weight="fill" size={16} className="shrink-0 text-neutral-400" />
          )}
          <span className="text-neutral-200">
            {approved ? "Aprobado" : "Rechazado"} por {by}
          </span>
          {typeof out?.note === "string" && out.note && (
            <span className="italic text-neutral-400">«{out.note}»</span>
          )}
        </div>
      )}
    </div>
  );
}

/** Tarjeta de `askHumanInput`: opciones como botones, o respuesta libre. */
export function ChoiceCard({ part, actionable, variant }: { part: Part; actionable: boolean; variant: Variant }) {
  const input = inputOf(part);
  const out = outputOf(part);
  const token = callIdOf(part);
  const options = Array.isArray(input.options)
    ? (input.options as { label?: string; detail?: string }[]).filter((o) => o?.label)
    : [];
  const [picked, setPicked] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const answered = typeof out?.answer === "string" ? out.answer : null;
  const chosen = answered ?? picked;
  const locked = !actionable || chosen !== null;

  async function answer(a: string) {
    if (locked && answered !== null) return;
    setPicked(a);
    setErr(null);
    try {
      await respond(token, { answer: a });
    } catch (e) {
      setPicked(null);
      setErr((e as Error).message);
    }
  }

  const question = String(input.question ?? "");
  const wrap = variant === "movil" ? "flex flex-col gap-2" : "ml-8 max-w-[580px] rounded-xl border border-neutral-800 bg-surface px-4 py-3.5";

  return (
    <div className={`animate-cl-in ${wrap}`}>
      {variant !== "movil" && (
        <div className="mb-2.5 flex items-center gap-2 text-[12px] text-accent-300">
          <QuestionIcon size={14} />
          Necesito una aclaración
          <span className="font-mono text-[11px] text-neutral-500">askHumanInput</span>
        </div>
      )}
      <div className="mb-2.5 text-[14px] leading-normal">{question}</div>
      {options.length > 0 ? (
        <div className="flex flex-col gap-2">
          {options.map((o) => {
            const isPicked = chosen !== null && chosen === o.label;
            return (
              <button
                key={o.label}
                disabled={locked}
                onClick={() => answer(o.label!)}
                className={`flex items-center justify-between gap-3 rounded-md border px-3 py-2.5 text-left transition-[opacity,border-color,background] duration-[250ms] enabled:hover:bg-accent-900 ${
                  isPicked ? "border-accent" : "border-neutral-800"
                } ${chosen !== null && !isPicked ? "opacity-40" : ""} ${variant === "movil" ? "min-h-11 rounded-[14px]" : ""}`}
              >
                <span className="flex flex-col gap-0.5">
                  <span className="text-[14px] font-medium">{o.label}</span>
                  {o.detail && <span className="text-[12px] text-neutral-400">{o.detail}</span>}
                </span>
                {isPicked && <CheckCircleIcon weight="fill" size={18} className="shrink-0 text-accent" />}
              </button>
            );
          })}
        </div>
      ) : answered !== null ? (
        <div className="flex items-center gap-2 text-[13px] text-neutral-200">
          <CheckCircleIcon weight="fill" size={16} className="text-accent" />
          {answered || "(sin texto)"}
        </div>
      ) : actionable ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) answer(text.trim());
          }}
          className="flex gap-2"
        >
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Tu respuesta…"
            disabled={picked !== null}
            className="h-[34px] flex-1 rounded-md border border-neutral-800 bg-transparent px-3 text-[13.5px] outline-none focus:border-accent-700"
          />
          <button disabled={!text.trim() || picked !== null} className={`${BTN_PRIMARY} h-[34px]`}>
            Responder
          </button>
        </form>
      ) : (
        <span className="flex items-center gap-2 text-[12.5px] text-neutral-300">
          <Pulse />
          Esperando la respuesta del consultorio
        </span>
      )}
      {err && <p className="mt-2 text-[12px] text-neutral-300">{err}</p>}
    </div>
  );
}

/** Dibuja un mensaje completo, parte por parte, en orden. */
export function MessageView({
  msg,
  streaming,
  canAct,
  variant,
}: {
  msg: UIMsg;
  /** Este es el último mensaje y el stream sigue abierto. */
  streaming: boolean;
  canAct: boolean;
  variant: Variant;
}) {
  const parts = msg.parts as Part[];
  if (msg.role === "user") {
    const text = parts
      .filter((p) => p.type === "text")
      .map((p) => String((p as { text?: string }).text ?? ""))
      .join("\n")
      .trim();
    return text ? <UserBubble text={text} variant={variant} /> : null;
  }
  const lastTextIdx = parts.findLastIndex((p) => p.type === "text");
  const quick = Boolean((msg.metadata as { quick?: boolean } | undefined)?.quick);
  return (
    <>
      {quick && (
        <span
          className={`flex items-center gap-1.5 text-[11.5px] text-neutral-500 ${variant === "movil" ? "px-1.5" : "pl-8"}`}
          title="Respondida desde los datos del consultorio, sin usar el modelo de IA"
        >
          <LightningIcon size={12} />
          Respuesta directa · sin IA
        </span>
      )}
      {parts.map((p, i) => {
        if (p.type === "text") {
          const text = String((p as { text?: string }).text ?? "").trim();
          if (!text) return null;
          return (
            <AgentText
              key={i}
              text={text}
              streaming={streaming && i === lastTextIdx && i === parts.length - 1}
              variant={variant}
            />
          );
        }
        if (!isToolPart(p)) return null;
        const name = toolNameOf(p);
        if (name === "requestHumanApproval")
          return <ApprovalCard key={callIdOf(p) || i} part={p} actionable={canAct} variant={variant} />;
        if (name === "askHumanInput")
          return <ChoiceCard key={callIdOf(p) || i} part={p} actionable={canAct} variant={variant} />;
        return <ToolLine key={callIdOf(p) || i} part={p} variant={variant} />;
      })}
    </>
  );
}

/** ¿Hay que mostrar "Pensando"? Mientras se envía, o entre pasos del modelo. */
export function showThinking(messages: UIMsg[], status: string): boolean {
  if (status === "submitted") return true;
  if (status !== "streaming") return false;
  const last = messages.at(-1);
  if (!last || last.role !== "assistant") return true;
  const parts = last.parts as Part[];
  const tail = parts.at(-1);
  if (!tail) return true;
  if (tail.type === "step-start") return true;
  if (isToolPart(tail)) {
    const name = toolNameOf(tail);
    if (name === "requestHumanApproval" || name === "askHumanInput") return false;
    return toolDone(tail);
  }
  return false;
}

export function ErrorLine({ message }: { message: string }) {
  return (
    <p className="flex items-center gap-2 pl-8 text-[13px] text-neutral-300">
      <WarningIcon size={14} />
      {message}
    </p>
  );
}

