"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowCounterClockwiseIcon,
  CheckIcon,
  MicrophoneIcon,
  PauseIcon,
  SignatureIcon,
  StopIcon,
  WarningIcon,
} from "@phosphor-icons/react";
import type { Actor } from "@/lib/domain/types";
import type { ClinicalNote, ConsultationRow, TranscriptSegment } from "@/lib/db/repo";
import type { Proposal } from "@/lib/domain/consultation";
import type { StockItem } from "@/lib/domain/stock";
import { usePoll } from "../assistant/panels";
import { PatientPicker, type PatientHit, BTN, FIELD } from "../system-shared";
import { BTN_GHOST, BTN_PRIMARY, Caret, FadeRule, firstName, greeting, initials, Pulse, Spinner } from "../ui";
import { useMicLevel, useSpeechRecognition } from "../use-speech";

/*
 * 1c · Consulta con dictado.
 *   idle → rec ⇄ paused → writing → review → signing → signed
 * La transcripción corre en el navegador (use-speech.ts); al finalizar, el
 * servidor redacta la nota y propone acciones; nada se ejecuta hasta "Firmar".
 */

/** Línea del dictado + medidas de voz que se mandan al redactar (no se guardan). */
type Line = TranscriptSegment & { gapMs?: number; pitchHz?: number };

type Phase = "idle" | "rec" | "paused" | "writing" | "review" | "signing" | "signed";

type View = {
  consultation: ConsultationRow;
  patient?: {
    id: string;
    fullName: string;
    age: number;
    coverage: string;
    allergies: string[];
    conditions: string[];
    medications: string[];
  };
  provider?: { name: string; specialty: string; room: string };
  appointment?: { id: string; time: string; reason: string; status: string };
};

const NOTE_SECTIONS: { key: keyof ClinicalNote; label: string }[] = [
  { key: "motivo", label: "Motivo de consulta" },
  { key: "subjetivo", label: "Subjetivo" },
  { key: "examen", label: "Examen físico" },
  { key: "plan", label: "Plan" },
];

const KIND_LABEL: Record<Proposal["kind"], string> = { rx: "Receta", lab: "Orden", turno: "Turno", msg: "Mensaje" };

const STEPS = ["Dictado", "Nota clínica", "Receta y órdenes", "Firma"];
const STEP_IDX: Record<Phase, number> = { idle: 0, rec: 0, paused: 0, writing: 1, review: 2, signing: 3, signed: 4 };

const fmtTimer = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

export function ConsultaView({
  actor,
  appointmentId,
  onAppointmentChange,
}: {
  actor: Actor;
  appointmentId: string | null;
  onAppointmentChange: (id: string | null) => void;
}) {
  const [view, setView] = useState<View | null>(null);
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  const open = useCallback(async (body: { appointmentId?: string; patientId?: string }) => {
    setOpening(true);
    setOpenError(null);
    try {
      const r = await fetch("/api/consultations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? "No se pudo abrir la consulta.");
      setView(j as View);
      setNonce((n) => n + 1);
    } catch (e) {
      setOpenError((e as Error).message);
    } finally {
      setOpening(false);
    }
  }, []);

  useEffect(() => {
    if (!appointmentId) return;
    const go = () => open({ appointmentId });
    go();
  }, [appointmentId, open]);

  if (!view) {
    return (
      <ConsultaPicker
        actor={actor}
        busy={opening}
        error={openError}
        onPickAppointment={(id) => onAppointmentChange(id)}
        onPickPatient={(id) => open({ patientId: id })}
      />
    );
  }

  return (
    <ConsultaSession
      key={`${view.consultation.id}-${nonce}`}
      actor={actor}
      view={view}
      onClose={() => {
        setView(null);
        onAppointmentChange(null);
      }}
    />
  );
}

// ---------------------------------------------------------------------------
// Elegir a quién se atiende
// ---------------------------------------------------------------------------

type Agenda = {
  role: string;
  inAttention: { appointmentId: string; patientName: string; scheduled: string } | null;
  next: { appointmentId: string; patientName: string; reason: string; scheduled: string } | null;
  upcoming: { appointmentId: string; patientName: string; scheduled: string }[];
};

function ConsultaPicker({
  actor,
  busy,
  error,
  onPickAppointment,
  onPickPatient,
}: {
  actor: Actor;
  busy: boolean;
  error: string | null;
  onPickAppointment: (id: string) => void;
  onPickPatient: (id: string) => void;
}) {
  const [agenda] = usePoll<Agenda>("/api/agenda", 5000);
  const [patient, setPatient] = useState<PatientHit | null>(null);
  const list = agenda
    ? [
        ...(agenda.inAttention ? [{ ...agenda.inAttention, tag: "En atención" }] : []),
        ...(agenda.next ? [{ ...agenda.next, tag: "Próximo" }] : []),
        ...(agenda.upcoming ?? []).map((u) => ({ ...u, tag: "" })),
      ]
    : [];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <TopBar actor={actor} phase="idle" />
      <div className="flex-1 overflow-y-auto px-7 py-10">
        <div className="mx-auto flex max-w-[640px] flex-col gap-6">
          <div className="flex flex-col gap-2">
            <h1 className="font-display text-[30px] font-medium leading-[1.15] tracking-[-.01em]" suppressHydrationWarning>
              {firstName(actor.name)}, {greeting().toLowerCase()} para atender: ¿con quién querés arrancar?
            </h1>
            <p className="text-[14px] leading-normal text-neutral-400">
              Elegí el turno y hablá normalmente con el paciente. Klavdia transcribe, separa quién habla y redacta la
              nota; vos revisás y firmás. Nada se envía sin tu firma.
            </p>
          </div>
          <div className="flex flex-col border-t border-neutral-800">
            {!agenda && <p className="py-4 text-[13px] text-neutral-500">Cargando agenda…</p>}
            {agenda && list.length === 0 && (
              <p className="py-4 text-[13px] text-neutral-400">No quedan turnos hoy. Podés abrir una consulta sin turno.</p>
            )}
            {list.map((it) => (
              <div key={it.appointmentId} className="cl-row flex items-center gap-4 border-b border-neutral-800 py-3.5">
                <span className="w-14 shrink-0 tabular-nums text-neutral-400">{it.scheduled}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px]">{it.patientName}</span>
                  <span className="block truncate text-[12.5px] text-neutral-500">{"reason" in it ? it.reason : ""}</span>
                </span>
                {it.tag && <span className="text-[12.5px] font-medium text-fg">{it.tag}</span>}
                <button
                  disabled={busy}
                  onClick={() => onPickAppointment(it.appointmentId)}
                  className={`${it.tag ? BTN_PRIMARY : BTN_GHOST} h-8 shrink-0 px-3`}
                >
                  <MicrophoneIcon size={14} />
                  Abrir consulta
                </button>
              </div>
            ))}
          </div>
          <div className="flex flex-col gap-2.5">
            <span className="text-[11px] uppercase tracking-[.08em] text-neutral-500">Consulta sin turno</span>
            <PatientPicker selected={patient} onSelect={setPatient} />
            <button
              disabled={!patient || busy}
              onClick={() => patient && onPickPatient(patient.patientId)}
              className={`${BTN_PRIMARY} h-9 self-start`}
            >
              {busy ? <Spinner /> : <MicrophoneIcon size={15} />}
              Abrir consulta
            </button>
          </div>
          {error && (
            <p className="flex items-center gap-2 text-[13px] text-neutral-300">
              <WarningIcon size={14} />
              {error}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function TopBar({
  actor,
  phase,
  onReset,
}: {
  actor: Actor;
  phase: Phase;
  onReset?: () => void;
}) {
  const idx = STEP_IDX[phase];
  return (
    <header className="cl-hl flex h-14 shrink-0 items-center gap-[18px] px-6">
      <span className="truncate text-[13px] text-neutral-400">
        Consulta · {actor.name}
        {actor.activeOrg?.specialty ? ` · ${actor.activeOrg.specialty}` : ""}
      </span>
      <span className="flex-1" />
      <ol className="hidden items-center gap-1.5 md:flex" aria-label="Pasos">
        {STEPS.map((label, i) => {
          const done = i < idx;
          const cur = i === idx;
          return (
            <li key={label} className="flex items-center gap-2 px-1" aria-current={cur ? "step" : undefined}>
              <span
                className={`flex h-[22px] w-[22px] items-center justify-center rounded-full border text-[11px] transition-all duration-300 ${
                  cur
                    ? "border-accent bg-accent text-bg"
                    : done
                      ? "border-accent text-fg"
                      : "border-neutral-700 text-neutral-500"
                }`}
              >
                {done ? <CheckIcon size={12} weight="bold" /> : i + 1}
              </span>
              <span
                className={`text-[12.5px] transition-colors duration-300 ${
                  cur ? "text-fg" : done ? "text-neutral-300" : "text-neutral-500"
                }`}
              >
                {label}
              </span>
              {i < STEPS.length - 1 && <span className="h-px w-5 bg-neutral-800" />}
            </li>
          );
        })}
      </ol>
      <span className="flex-1" />
      {onReset && (
        <button onClick={onReset} className={`${BTN_GHOST} h-[30px]`}>
          <ArrowCounterClockwiseIcon size={14} />
          {phase === "signed" ? "Nueva consulta" : "Salir"}
        </button>
      )}
    </header>
  );
}

// ---------------------------------------------------------------------------
// La sesión de consulta
// ---------------------------------------------------------------------------

function ConsultaSession({ actor, view, onClose }: { actor: Actor; view: View; onClose: () => void }) {
  const c = view.consultation;
  const resumed = c.status === "signed" ? "signed" : c.note ? "review" : "idle";
  const [phase, setPhase] = useState<Phase>(resumed);
  const [lines, setLines] = useState<Line[]>(c.transcript);
  const [seconds, setSeconds] = useState(c.durationSeconds);
  const [note, setNote] = useState<ClinicalNote | null>(c.note);
  const [typed, setTyped] = useState(c.note ? Infinity : 0);
  const [proposals, setProposals] = useState<Proposal[]>(c.proposals as Proposal[]);
  const [selected, setSelected] = useState<Record<string, boolean>>(() =>
    Object.fromEntries((c.proposals as Proposal[]).map((p) => [p.id, p.kind !== "msg"])),
  );
  const [done, setDone] = useState<string[]>(c.status === "signed" ? c.executed : []);
  const [failed, setFailed] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [consent, setConsent] = useState(c.transcript.length > 0);
  const [manual, setManual] = useState("");

  const speech = useSpeechRecognition({
    onFinal: (text) => setLines((l) => [...l, { speaker: "?", text }]),
  });

  const rec = phase === "rec";

  const orbRef = useRef<HTMLDivElement>(null);
  useMicLevel(rec, (lvl) => {
    if (orbRef.current) orbRef.current.style.transform = `scale(${1 + lvl * 0.12})`;
  });

  // Reloj del dictado
  useEffect(() => {
    if (!rec) return;
    const id = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [rec]);

  // Escritura progresiva de la nota (la nota es real; el tipeo es solo la entrada en escena).
  const total = note ? NOTE_SECTIONS.reduce((a, s) => a + note[s.key].length, 0) : 0;
  useEffect(() => {
    if (phase !== "writing" || !note) return;
    const id = setInterval(() => {
      setTyped((t) => {
        const n = t + 4;
        if (n >= total) {
          clearInterval(id);
          setPhase("review");
        }
        return n;
      });
    }, 18);
    return () => clearInterval(id);
  }, [phase, note, total]);

  const transcriptRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = transcriptRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines, speech.interim]);

  function startRec() {
    setError(null);
    speech.start();
    setPhase("rec");
  }
  function pauseRec() {
    speech.stop();
    setPhase("paused");
  }
  function addManual() {
    const t = manual.trim();
    if (!t) return;
    setLines((l) => [...l, { speaker: "?", text: t }]);
    setManual("");
    if (phase === "idle") setPhase("paused");
  }

  async function finish() {
    speech.stop();
    setPhase("writing");
    setTyped(0);
    setNote(null);
    setError(null);
    try {
      const r = await fetch(`/api/consultations/${c.id}/note`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ segments: lines.map(({ text, gapMs, pitchHz }) => ({ text, gapMs, pitchHz })), durationSeconds: seconds }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? "No se pudo redactar la nota.");
      setLines(j.transcript);
      setProposals(j.proposals);
      setSelected(Object.fromEntries((j.proposals as Proposal[]).map((p) => [p.id, p.kind !== "msg"])));
      setNote(j.note);
    } catch (e) {
      setError((e as Error).message);
      setPhase("paused");
    }
  }

  async function sign() {
    if (!note) return;
    setPhase("signing");
    setError(null);
    try {
      const r = await fetch(`/api/consultations/${c.id}/sign`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ note, selected: Object.keys(selected).filter((k) => selected[k]) }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? "No se pudo firmar.");
      setDone(j.done);
      setFailed(j.failed ?? []);
      setPhase("signed");
    } catch (e) {
      setError((e as Error).message);
      setPhase("review");
    }
  }

  const canFinish = (rec || phase === "paused") && lines.length > 0;
  const showActs = phase === "review" || phase === "signing" || phase === "signed";
  const sel = proposals.filter((p) => selected[p.id]);
  const stateLabel: Record<Phase, string> = {
    idle: "Tocá la esfera para dictar",
    rec: "Escuchando…",
    paused: "En pausa",
    writing: "Dictado finalizado",
    review: "Dictado finalizado",
    signing: "Dictado finalizado",
    signed: "Consulta cerrada",
  };
  const p = view.patient;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <TopBar actor={actor} phase={phase} onReset={onClose} />

      {/* Franja del paciente */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-[18px] gap-y-2 border-b border-neutral-800 px-6 py-3.5">
        <div className="flex h-[38px] w-[38px] items-center justify-center rounded-full bg-surface text-[13px] text-neutral-300 shadow-sm">
          {p ? initials(p.fullName) : "··"}
        </div>
        <div className="flex flex-col">
          <span className="text-[16px] font-medium">{p?.fullName}</span>
          <span className="text-[12.5px] text-neutral-400">
            {p?.age} años · {p?.coverage}
            {view.appointment ? ` · ${view.appointment.reason}` : ""}
          </span>
        </div>
        <span className="flex items-center gap-[5px] rounded-pill border border-accent-700 px-2 py-[3px] text-[11.5px] text-accent-200">
          <WarningIcon size={12} />
          {p?.allergies.length ? `Alergia: ${p.allergies.join(", ")}` : "Sin alergias conocidas"}
        </span>
        {p && p.medications.length > 0 && (
          <span className="hidden text-[12.5px] text-neutral-400 lg:inline">{p.medications.join(" · ")}</span>
        )}
        <span className="flex-1" />
        {view.appointment && (
          <span className="text-[12.5px] text-neutral-400">
            Turno {view.appointment.time}
            {view.provider?.room ? ` · ${view.provider.room}` : ""}
          </span>
        )}
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[460px_minmax(0,1fr)] lg:overflow-hidden">
        {/* Izquierda: esfera + transcripción */}
        <div className="flex min-h-0 flex-col border-neutral-800 lg:border-r">
          <div className="flex flex-col items-center gap-4 border-b border-neutral-800 px-6 pb-[22px] pt-[30px]">
            <button
              onClick={() => (rec ? pauseRec() : phase === "idle" || phase === "paused" ? consent && startRec() : null)}
              disabled={!consent && !rec}
              title={rec ? "Pausar" : "Dictar"}
              aria-label={rec ? "Pausar dictado" : "Empezar a dictar"}
              className="flex h-[170px] w-[170px] items-center justify-center rounded-full disabled:cursor-not-allowed"
            >
              <Orb rec={rec} writing={phase === "writing"} innerRef={orbRef} />
            </button>
            <div className="flex flex-col items-center gap-0.5">
              <span className="text-[22px] font-medium tabular-nums tracking-[-.01em]">{fmtTimer(seconds)}</span>
              <span className="text-[12.5px] text-neutral-400" aria-live="polite">
                {stateLabel[phase]}
              </span>
            </div>
            {(phase === "idle" || phase === "rec" || phase === "paused") && (
              <>
                <div className="flex gap-2">
                  <button
                    onClick={() => (rec ? pauseRec() : startRec())}
                    disabled={!consent || !speech.supported}
                    className={`${BTN_GHOST} h-[34px] px-3.5 text-neutral-200`}
                  >
                    {rec ? <PauseIcon size={14} /> : <MicrophoneIcon size={14} />}
                    {rec ? "Pausar" : phase === "paused" ? "Continuar" : "Dictar"}
                  </button>
                  <button onClick={finish} disabled={!canFinish} className={`${BTN_PRIMARY} h-[34px]`}>
                    <StopIcon size={14} />
                    Finalizar dictado
                  </button>
                </div>
                {!consent && (
                  <label className="flex max-w-[340px] cursor-pointer items-start gap-2 text-[12.5px] leading-[1.45] text-neutral-400">
                    <input
                      type="checkbox"
                      checked={consent}
                      onChange={(e) => setConsent(e.target.checked)}
                      className="mt-0.5 accent-[var(--cl-accent)]"
                    />
                    El paciente sabe que la consulta se transcribe para armar la nota clínica.
                  </label>
                )}
              </>
            )}
            {(speech.error || !speech.supported) && (
              <p className="max-w-[360px] text-center text-[12.5px] leading-[1.45] text-neutral-400">
                {speech.error ??
                  "Este navegador no transcribe en vivo (usá Chrome, Edge o Safari). Podés escribir lo conversado abajo."}
              </p>
            )}
          </div>

          <div className="flex justify-between px-6 pb-1.5 pt-3.5 text-[11px] uppercase tracking-[.08em] text-neutral-500">
            <span>Transcripción en vivo</span>
            <span className="normal-case tracking-normal">Español (AR)</span>
          </div>
          <div
            ref={transcriptRef}
            className="flex min-h-[200px] flex-1 flex-col gap-3 overflow-y-auto px-6 pb-5 pt-1.5"
          >
            {lines.length === 0 && !speech.interim && (
              <p className="pt-2 text-[13.5px] leading-[1.55] text-neutral-400">
                Tocá el micrófono y hablá normalmente con el paciente. Klavdia separa quién habla y escribe la nota
                por vos.
              </p>
            )}
            {lines.map((l, i) => (
              <div key={i} className="grid animate-cl-in grid-cols-[62px_1fr] gap-2.5">
                <SpeakerTag speaker={l.speaker} />
                <span className="text-[14px] leading-[1.55] text-neutral-200">{l.text}</span>
              </div>
            ))}
            {speech.interim && (
              <div className="grid grid-cols-[62px_1fr] gap-2.5">
                <SpeakerTag speaker="?" />
                <span className="text-[14px] leading-[1.55] text-neutral-400">
                  {speech.interim}
                  <Caret />
                </span>
              </div>
            )}
          </div>
          {(phase === "idle" || phase === "paused") && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                addManual();
              }}
              className="flex gap-2 border-t border-neutral-800 px-6 py-3"
            >
              <input
                value={manual}
                onChange={(e) => setManual(e.target.value)}
                placeholder="Agregar una línea a mano…"
                className="h-8 min-w-0 flex-1 rounded-md border border-neutral-800 bg-transparent px-2.5 text-[13px] outline-none focus:border-accent-700"
              />
              <button disabled={!manual.trim()} className={`${BTN_GHOST} h-8`}>
                Agregar
              </button>
            </form>
          )}
        </div>

        {/* Derecha: nota clínica */}
        <div className="flex min-h-0 flex-col">
          <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-8 py-[22px]">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <h2 className="font-display text-[22px] font-medium leading-tight tracking-[-.01em]">Nota clínica</h2>
              {phase === "writing" && (
                <span className="flex items-center gap-2 text-[12.5px] text-neutral-400">
                  <Pulse />
                  Klavdia está redactando…
                </span>
              )}
              {phase === "review" && (
                <span className="text-[12.5px] text-neutral-400">Borrador · revisá y editá antes de firmar</span>
              )}
            </div>

            {!note ? (
              <NoteSkeleton />
            ) : (
              <NoteBody
                note={note}
                typed={phase === "writing" ? typed : Infinity}
                editable={phase === "review"}
                onChange={setNote}
              />
            )}

            {showActs && note && (
              <div className="flex animate-cl-in flex-col gap-2.5 [animation-duration:.4s]">
                <FadeRule />
                <span className="text-[11px] uppercase tracking-[.08em] text-neutral-500">Acciones detectadas en el dictado</span>
                {proposals.length === 0 ? (
                  <p className="text-[13px] text-neutral-400">
                    No se detectaron recetas, estudios ni controles en lo que dijiste.
                  </p>
                ) : (
                  <div className="flex flex-col">
                    {proposals.map((a, i) => {
                      const on = Boolean(selected[a.id]);
                      const blocked = a.kind === "turno" && !a.slotId;
                      return (
                        <button
                          key={a.id}
                          disabled={phase !== "review" || blocked}
                          onClick={() => setSelected((s) => ({ ...s, [a.id]: !s[a.id] }))}
                          aria-pressed={on}
                          className={`grid animate-cl-in grid-cols-[18px_minmax(0,1fr)_auto] items-start gap-3 border-b border-neutral-800 py-3 text-left transition-colors disabled:cursor-default ${
                            blocked ? "opacity-60" : ""
                          }`}
                          style={{ animationDelay: `${i * 0.08}s` }}
                        >
                          <span
                            className={`mt-0.5 flex h-[18px] w-[18px] items-center justify-center rounded-[5px] border-[1.5px] text-bg transition-colors ${
                              on && !blocked ? "border-fg bg-fg" : "border-neutral-600"
                            }`}
                          >
                            {on && !blocked && <CheckIcon size={11} weight="bold" />}
                          </span>
                          <span className="flex min-w-0 flex-col gap-0.5">
                            <span className={`text-[14px] ${on && !blocked ? "" : "text-neutral-500"}`}>{a.title}</span>
                            <span className="text-[12.5px] leading-[1.4] text-neutral-500">{a.detail}</span>
                            {a.kind === "msg" && on && (
                              <span className="mt-1 text-[12px] italic leading-[1.4] text-neutral-300">«{a.body}»</span>
                            )}
                          </span>
                          <span className="rounded-pill border border-neutral-800 px-2 py-[2px] text-[11.5px] text-neutral-400">
                            {KIND_LABEL[a.kind]}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {phase === "signed" && (
              <div className="flex animate-cl-in flex-col gap-1">
                <div className="mb-2 flex flex-wrap items-center gap-3">
                  <span className="flex h-7 w-7 items-center justify-center rounded-full bg-fg text-bg">
                    <CheckIcon size={14} weight="bold" />
                  </span>
                  <span className="font-display text-[22px] font-medium leading-tight tracking-[-.01em]">Consulta cerrada</span>
                  <span className="text-[12.5px] text-neutral-400">Firmada por {actor.name}</span>
                </div>
                <span className="text-[11px] uppercase tracking-[.08em] text-neutral-500">Lo que se hizo</span>
                {done.map((t, i) => (
                  <span
                    key={t}
                    className="grid animate-cl-in grid-cols-[18px_1fr_auto] items-center gap-3 border-b border-neutral-800 py-3 text-[14px]"
                    style={{ animationDelay: `${i * 0.12}s` }}
                  >
                    <CheckIcon size={14} />
                    {t}
                    <span className="rounded-pill border border-fg px-2 py-[2px] text-[11.5px]">Hecho</span>
                  </span>
                ))}
                {failed.map((t) => (
                  <span key={t} className="flex items-center gap-2 border-b border-neutral-800 py-3 text-[13px] text-neutral-300">
                    <WarningIcon size={14} />
                    {t}
                  </span>
                ))}
              </div>
            )}

            {phase === "signed" && <InsumosPanel consultationId={c.id} appointmentId={view.appointment?.id} />}

            {error && (
              <p className="flex items-center gap-2 text-[13px] text-neutral-300">
                <WarningIcon size={14} />
                {error}
              </p>
            )}
          </div>

          {(phase === "review" || phase === "signing") && (
            <div className="flex shrink-0 animate-cl-in items-center gap-3 border-t border-neutral-800 px-8 py-3.5">
              <span className="text-[13px] text-neutral-400">
                Nota + {sel.length} {sel.length === 1 ? "acción" : "acciones"} · todo queda en el expediente
              </span>
              <span className="flex-1" />
              <button onClick={sign} disabled={phase === "signing"} className={`${BTN_PRIMARY} h-[38px] px-[18px] text-[14px]`}>
                {phase === "signing" ? <Spinner /> : <SignatureIcon size={16} />}
                {phase === "signing" ? "Firmando…" : "Firmar y enviar"}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function SpeakerTag({ speaker }: { speaker: TranscriptSegment["speaker"] }) {
  if (speaker === "medico")
    return <span className="pt-[3px] text-[11px] uppercase tracking-[.06em] text-accent-300">Médico</span>;
  if (speaker === "paciente")
    return <span className="pt-[3px] text-[11px] uppercase tracking-[.06em] text-neutral-400">Paciente</span>;
  return <span className="pt-[3px] text-[11px] uppercase tracking-[.06em] text-neutral-600">···</span>;
}

/** La esfera: único color de la UI. Escala con la amplitud real del micrófono. */
function Orb({
  rec,
  writing,
  innerRef,
}: {
  rec: boolean;
  writing: boolean;
  innerRef: React.RefObject<HTMLDivElement | null>;
}) {
  const spd = rec ? 2.4 : writing ? 4 : 10;
  return (
    <div ref={innerRef} className="transition-transform duration-75 ease-out">
      <div
        className="cl-orb relative h-[150px] w-[150px] overflow-hidden rounded-full"
        style={{
          background: "var(--orb-bg)",
          boxShadow: rec ? "var(--orb-glow-rec)" : "var(--orb-glow-idle)",
          animation: rec ? "none" : "cl-breathe 5s ease-in-out infinite",
          transition: "box-shadow .6s",
        }}
      >
        <div
          className="absolute inset-[-30%]"
          style={{
            background: "var(--orb-conic)",
            filter: "blur(22px)",
            opacity: rec ? 0.95 : 0.55,
            transition: "opacity .6s",
            animation: `cl-spin ${spd}s linear infinite`,
          }}
        />
        <div
          className="absolute inset-[-15%]"
          style={{
            background: "radial-gradient(circle at 35% 30%, rgba(255,255,255,.8), transparent 42%)",
            mixBlendMode: "screen",
            filter: "blur(6px)",
            animation: `cl-spin ${spd * 1.5}s linear infinite reverse`,
          }}
        />
        <div className="absolute inset-0 rounded-full" style={{ background: "var(--orb-shade)" }} />
        <div className="absolute inset-0 rounded-full" style={{ boxShadow: "var(--orb-edge)" }} />
      </div>
    </div>
  );
}

function NoteSkeleton() {
  const shimmer = {
    background:
      "linear-gradient(90deg, var(--cl-n900) 0%, var(--cl-surface) 50%, var(--cl-n900) 100%)",
    backgroundSize: "480px 100%",
  };
  return (
    <div className="flex flex-col gap-[18px]">
      <div className="flex flex-col gap-2">
        <span className="h-2.5 w-[110px] rounded bg-neutral-900" />
        <span className="h-3 animate-cl-shimmer rounded" style={shimmer} />
        <span className="h-3 w-[72%] rounded bg-neutral-900" />
      </div>
      <div className="flex flex-col gap-2">
        <span className="h-2.5 w-20 rounded bg-neutral-900" />
        <span className="h-3 animate-cl-shimmer rounded" style={shimmer} />
        <span className="h-3 w-[84%] rounded bg-neutral-900" />
        <span className="h-3 w-[56%] rounded bg-neutral-900" />
      </div>
      <div className="text-[13px] text-neutral-400">La nota se redacta sola al finalizar el dictado.</div>
    </div>
  );
}

function NoteBody({
  note,
  typed,
  editable,
  onChange,
}: {
  note: ClinicalNote;
  typed: number;
  editable: boolean;
  onChange: (n: ClinicalNote) => void;
}) {
  const sections = useMemo(() => {
    const starts = NOTE_SECTIONS.map((_, i) =>
      NOTE_SECTIONS.slice(0, i).reduce((a, prev) => a + note[prev.key].length, 0),
    );
    return NOTE_SECTIONS.map((s, i) => {
      const text = note[s.key];
      const left = typed - starts[i];
      return { ...s, text, shown: left <= 0 ? null : text.slice(0, left), cur: left > 0 && left < text.length };
    });
  }, [note, typed]);

  return (
    <>
      {sections.map((s) =>
        s.shown === null ? null : (
          <div key={s.key} className="flex animate-cl-in flex-col gap-1">
            <span className="text-[11px] uppercase tracking-[.08em] text-neutral-500">{s.label}</span>
            {editable ? (
              <textarea
                value={s.text}
                onChange={(e) => onChange({ ...note, [s.key]: e.target.value })}
                rows={Math.max(1, Math.ceil(s.text.length / 70))}
                className="-mx-2 resize-none rounded-md border border-transparent bg-transparent px-2 py-1 text-[14.5px] leading-[1.6] text-neutral-200 outline-none transition-colors hover:border-neutral-800 focus:border-accent-700"
                placeholder="—"
              />
            ) : (
              <span className="text-[14.5px] leading-[1.6] text-neutral-200 [text-wrap:pretty]">
                {s.shown || "—"}
                {s.cur && <Caret />}
              </span>
            )}
          </div>
        ),
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// ¿Usaste insumos? — descuenta stock (FEFO) ligado a esta consulta
// ---------------------------------------------------------------------------

type InsumoUso = { item: StockItem; quantity: string };

function InsumosPanel({ consultationId, appointmentId }: { consultationId: string; appointmentId?: string }) {
  const [data] = usePoll<{ ok: boolean; overview: { items: StockItem[]; canManage: boolean } }>("/api/stock", 60000);
  const [q, setQ] = useState("");
  const [uses, setUses] = useState<InsumoUso[]>([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string[] | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const ov = data?.overview;
  // Sin stock cargado o sin permiso para descontar, el panel no aporta: no estorba.
  if (!ov || !ov.canManage || ov.items.length === 0) return null;

  const norm = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const picked = new Set(uses.map((u) => u.item.id));
  const hits = q.trim()
    ? ov.items.filter((i) => i.active && i.available > 0 && !picked.has(i.id) && norm(i.name).includes(norm(q))).slice(0, 5)
    : [];

  async function save() {
    setBusy(true);
    setErr(null);
    const out: string[] = [];
    const rest: InsumoUso[] = [];
    for (const u of uses) {
      try {
        const r = await fetch(`/api/stock/${u.item.id}/remove`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ quantity: Number(u.quantity), reason: "uso", consultationId, appointmentId }),
        });
        const j = await r.json();
        if (!r.ok || !j.ok) throw new Error(j.error ?? "No se pudo descontar.");
        out.push(`${u.item.name}: −${j.taken}${j.shortfall ? ` (faltaron ${j.shortfall})` : ""}${j.low ? " · stock bajo" : ""}`);
      } catch (e) {
        setErr(`${u.item.name}: ${(e as Error).message}`);
        rest.push(u);
      }
    }
    setUses(rest);
    if (out.length) setResult((prev) => [...(prev ?? []), ...out]);
    setBusy(false);
  }

  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-neutral-800 px-[18px] py-4">
      <span className="text-[14px] font-medium">¿Usaste insumos en esta consulta?</span>
      {result?.map((t) => (
        <span key={t} className="flex items-center gap-2 text-[13px] text-neutral-300">
          <CheckIcon size={14} />
          {t}
        </span>
      ))}
      {uses.map((u, i) => (
        <div key={u.item.id} className="flex items-center gap-2 text-[13px]">
          <span className="flex-1 truncate">{u.item.name}</span>
          <input
            type="number"
            min={1}
            max={u.item.available}
            value={u.quantity}
            onChange={(e) => setUses((all) => all.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))}
            className={`${FIELD} w-[72px]`}
          />
          <button onClick={() => setUses((all) => all.filter((_, j) => j !== i))} className={BTN_GHOST}>
            Quitar
          </button>
        </div>
      ))}
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar insumo…" className={FIELD} />
      {hits.map((i) => (
        <button
          key={i.id}
          className={`${BTN} justify-between`}
          onClick={() => {
            setUses((all) => [...all, { item: i, quantity: "1" }]);
            setQ("");
          }}
        >
          <span>{i.name}</span>
          <span className="text-neutral-400">disp. {i.available}</span>
        </button>
      ))}
      {err && (
        <p className="flex items-center gap-2 text-[13px] text-neutral-300">
          <WarningIcon size={14} />
          {err}
        </p>
      )}
      {uses.length > 0 && (
        <button
          onClick={save}
          disabled={busy || uses.some((u) => !(Number(u.quantity) >= 1))}
          className={`${BTN_PRIMARY} h-[34px] self-start`}
        >
          {busy ? <Spinner /> : <CheckIcon size={14} />}
          Descontar del stock
        </button>
      )}
    </div>
  );
}
