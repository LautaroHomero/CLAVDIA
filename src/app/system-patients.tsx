"use client";

import { useEffect, useState } from "react";
import { BTN, BTN_DARK, FIELD, fmtDateTime, localToday, NewPatientForm } from "./system-shared";
import { initials, Pill } from "./ui";

interface MedRow {
  id: string;
  name: string;
  dose: string;
  lastPrescribed: string;
  chronic: boolean;
}
interface Ficha {
  id: string;
  fullName: string;
  dni: string;
  dateOfBirth: string;
  phone: string;
  email: string;
  coverage: string;
  allergies: string[];
  activeConditions: string[];
  notes: string;
  medications: MedRow[];
}
interface Hit {
  patientId: string;
  fullName: string;
  dni: string;
  phone: string;
  email: string;
  coverage: string;
}

export function PatientsPanel({ onDone, canSeeNotes = false }: { onDone: (msg: string) => void; canSeeNotes?: boolean }) {
  const [view, setView] = useState<"browse" | "new">("browse");
  const [openId, setOpenId] = useState<string | null>(null);
  const [freshDni, setFreshDni] = useState<string | null>(null);

  const split = Boolean(openId) || view === "new";
  return (
    <div className={split ? "grid gap-10 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]" : "space-y-3"}>
      <div className={`min-w-0 space-y-3 ${split ? "hidden lg:block" : ""}`}>
        <div className="flex items-center justify-between">
          <h3 className="text-[14px] font-medium tracking-tight text-ink">Pacientes</h3>
          <button className={BTN_DARK} onClick={() => setView(view === "new" ? "browse" : "new")}>
            {view === "new" ? "Cerrar" : "+ Nuevo paciente"}
          </button>
        </div>
        <BrowsePatients onOpen={(id) => { setView("browse"); setOpenId(id); }} selectedId={openId} />
      </div>

      {view === "new" && !openId && (
        <div className="min-w-0 space-y-5">
          <div>
            <h2 className="font-display text-[22px] font-medium leading-tight tracking-[-.01em]">Nuevo paciente</h2>
            <p className="mt-1.5 text-[14px] text-neutral-400">
              Primero buscamos el DNI: si la persona ya tiene ficha en otro consultorio, la compartimos.
            </p>
          </div>
          <NewPatientForm
            onCancel={() => setView("browse")}
            onDone={(r) => {
              onDone(r.message);
              setView("browse");
              setOpenId(r.patientId);
              setFreshDni(r.alreadyExisted ? null : r.dni);
            }}
          />
        </div>
      )}

      {openId && (
        <div className="min-w-0">
          <FichaEditor
            key={openId}
            canSeeNotes={canSeeNotes}
            patientId={openId}
            freshlyCreatedDni={freshDni}
            onBack={() => {
              setOpenId(null);
              setFreshDni(null);
            }}
            onDone={onDone}
          />
        </div>
      )}
    </div>
  );
}

function BrowsePatients({ onOpen, selectedId }: { onOpen: (id: string) => void; selectedId?: string | null }) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [total, setTotal] = useState(0);

  useEffect(() => {
    let alive = true;
    const q = query.trim();
    const t = setTimeout(() => {
      const run = async () => {
        try {
          const d = await fetch(`/api/patients/search?q=${encodeURIComponent(q)}`, {
            cache: "no-store",
          }).then((r) => r.json());
          if (!alive) return;
          setHits(d.matches ?? []);
          setTotal(d.count ?? (d.matches?.length ?? 0));
        } catch {
          if (alive) setHits([]);
        }
      };
      run();
    }, 180);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [query]);

  const filtering = query.trim().length > 0;

  return (
    <div className="space-y-2">
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        aria-label="Filtrar pacientes"
        placeholder="Filtrar por nombre, DNI, email o celular"
        className={FIELD}
      />

      {hits === null ? (
        <p className="text-[12px] text-muted">Cargando pacientes…</p>
      ) : (
        <>
          <p className="text-[11px] text-muted">
            {filtering
              ? `${hits.length} de ${total} paciente${total === 1 ? "" : "s"}`
              : `${total} paciente${total === 1 ? "" : "s"} en el consultorio`}
          </p>
          {hits.length === 0 && (
            <p className="text-[12px] text-muted">
              {filtering
                ? "Ningún paciente coincide. Podés darlo de alta con “+ Nuevo paciente”."
                : "Todavía no hay pacientes. Cargá el primero con “+ Nuevo paciente”."}
            </p>
          )}
          <div className="max-h-[65vh] overflow-y-auto">
            {hits.map((h, idx) => (
              <button
                key={h.patientId}
                onClick={() => onOpen(h.patientId)}
                className={`cl-row cl-stagger flex w-full items-center gap-3 border-b border-neutral-800 py-3 text-left ${
                  selectedId === h.patientId ? "bg-surface" : ""
                }`}
                style={{ "--i": Math.min(idx, 12) } as React.CSSProperties}
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-neutral-800 text-[12px] text-neutral-400">
                  {initials(h.fullName)}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[14.5px] text-ink">{h.fullName}</span>
                  <span className="block truncate text-[12.5px] text-muted">
                    DNI {h.dni} · {h.coverage}
                    {h.phone ? ` · ${h.phone}` : ""}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

const LABEL = "text-[12px] text-neutral-500";

function FichaEditor({
  patientId,
  canSeeNotes,
  freshlyCreatedDni,
  onBack,
  onDone,
}: {
  patientId: string;
  /** Solo el/la médica ve la historia clínica (notas de sus consultas firmadas). */
  canSeeNotes: boolean;
  /** DNI of a ficha we just created, so we can offer to send the access instructions. */
  freshlyCreatedDni?: string | null;
  onBack: () => void;
  onDone: (msg: string) => void;
}) {
  const [ficha, setFicha] = useState<Ficha | null>(null);
  const [tab, setTab] = useState<"datos" | "historia">("datos");
  const [visits, setVisits] = useState<Visit[] | null>(null);
  const [openVisit, setOpenVisit] = useState<string | null>(null);

  useEffect(() => {
    if (!canSeeNotes) return;
    let alive = true;
    fetch(`/api/patients/${patientId}/consultations`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => alive && d.ok && setVisits(d.visits))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [patientId, canSeeNotes]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [initialDni, setInitialDni] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const run = async () => {
      setFicha(null);
      setError("");
      try {
        const d = await fetch(`/api/patients/${patientId}`, { cache: "no-store" }).then((r) => r.json());
        if (!alive) return;
        if (d.ok) {
          setFicha(d.patient);
          setInitialDni(d.patient.dni);
        } else {
          setError(d.error ?? "No se pudo cargar la ficha.");
        }
      } catch {
        if (alive) setError("No se pudo cargar la ficha.");
      }
    };
    run();
    return () => {
      alive = false;
    };
  }, [patientId]);

  function upd<K extends keyof Ficha>(k: K, v: Ficha[K]) {
    setFicha((f) => (f ? { ...f, [k]: v } : f));
  }

  async function save() {
    if (!ficha) return;
    // The DNI is the identity a person logs in with, in every consultorio they
    // attend — changing it here is a bigger deal than editing a note, so it
    // gets its own confirmation instead of riding along with "Guardar cambios".
    if (initialDni !== null && ficha.dni.trim() !== initialDni.trim()) {
      const confirmed = window.confirm(
        `Vas a cambiar el DNI de ${ficha.fullName}. Es el dato con el que esta persona inicia sesión en todos sus consultorios. ¿Confirmás el cambio?`,
      );
      if (!confirmed) return;
    }
    setBusy(true);
    setError("");
    try {
      const r = await fetch(`/api/patients/${patientId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          fullName: ficha.fullName,
          dni: ficha.dni,
          dateOfBirth: ficha.dateOfBirth,
          phone: ficha.phone,
          email: ficha.email,
          coverage: ficha.coverage,
          notes: ficha.notes,
          allergies: ficha.allergies,
          activeConditions: ficha.activeConditions,
        }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) {
        setError(d.error ?? "No se pudo guardar.");
        return;
      }
      setFicha(d.patient);
      setInitialDni(d.patient.dni);
      onDone("Ficha guardada.");
    } finally {
      setBusy(false);
    }
  }

  async function medApi(url: string, method: string, body?: unknown) {
    const r = await fetch(url, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const d = await r.json();
    if (r.ok && d.ok) setFicha((f) => (f ? { ...f, medications: d.medications } : f));
    else setError(d.error ?? "No se pudo actualizar la medicación.");
  }

  if (openVisit && ficha) {
    return <VisitSheet patientId={patientId} patientName={ficha.fullName} visitId={openVisit} onBack={() => setOpenVisit(null)} />;
  }

  return (
    <div className="space-y-3">
      <button className="text-[12px] font-medium text-muted hover:text-ink" onClick={onBack}>
        ← volver a pacientes
      </button>

      {freshlyCreatedDni && ficha?.dni === freshlyCreatedDni && <AccessInstructionsPrompt dni={freshlyCreatedDni} />}

      {error && <p className="text-[12px] text-neutral-200">{error}</p>}
      {ficha && (
        <div className="flex items-center gap-3.5 pb-1">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-neutral-800 text-[14px] text-neutral-400">
            {initials(ficha.fullName)}
          </span>
          <div className="min-w-0">
            <h2 className="truncate font-display text-[22px] font-medium leading-tight tracking-[-.01em]">{ficha.fullName}</h2>
            <span className="text-[13px] text-neutral-400">
              DNI {ficha.dni}
              {ficha.coverage ? ` · ${ficha.coverage}` : ""}
            </span>
          </div>
        </div>
      )}
      {ficha && (ficha.allergies.length > 0 || ficha.activeConditions.length > 0) && (
        <div className="flex flex-wrap gap-2">
          {ficha.allergies.map((a) => (
            <Pill key={`a-${a}`} className="!border-accent !text-fg">
              Alergia: {a}
            </Pill>
          ))}
          {ficha.activeConditions.map((c) => (
            <Pill key={`c-${c}`}>{c}</Pill>
          ))}
        </div>
      )}
      {ficha && canSeeNotes && (
        <div className="flex w-fit rounded-md border border-neutral-800 p-0.5 text-[12.5px]" role="group" aria-label="Secciones de la ficha">
          {(
            [
              ["datos", "Datos"],
              ["historia", visits ? `Historia clínica · ${visits.length}` : "Historia clínica"],
            ] as const
          ).map(([v, label]) => (
            <button
              key={v}
              onClick={() => setTab(v)}
              aria-pressed={tab === v}
              className={`rounded-[6px] px-3 py-1.5 transition-colors ${tab === v ? "bg-accent-800 text-fg" : "text-neutral-400 hover:text-fg"}`}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {!ficha ? (
        <p className="text-[13px] text-muted">Cargando ficha…</p>
      ) : tab === "historia" ? (
        <HistoriaClinica visits={visits} patientId={patientId} onOpen={setOpenVisit} />
      ) : (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Nombre y apellido" value={ficha.fullName} onChange={(v) => upd("fullName", v)} />
            <Field label="DNI" value={ficha.dni} onChange={(v) => upd("dni", v)} />
            <Field
              label="Fecha de nacimiento"
              value={ficha.dateOfBirth}
              onChange={(v) => upd("dateOfBirth", v)}
              type="date"
              max={localToday()}
            />
            <Field label="Cobertura" value={ficha.coverage} onChange={(v) => upd("coverage", v)} />
            <Field label="Teléfono" value={ficha.phone} onChange={(v) => upd("phone", v)} />
            <Field label="Email" value={ficha.email} onChange={(v) => upd("email", v)} />
          </div>

          <ChipEditor
            label="Alergias"
            items={ficha.allergies}
            onChange={(v) => upd("allergies", v)}
          />
          <ChipEditor
            label="Condiciones activas"
            items={ficha.activeConditions}
            onChange={(v) => upd("activeConditions", v)}
          />

          <div className="space-y-1.5">
            <p className={LABEL}>Notas internas</p>
            <textarea
              value={ficha.notes}
              onChange={(e) => upd("notes", e.target.value)}
              rows={3}
              className={`${FIELD} light:rounded-[14px]!`}
            />
          </div>

          <div className="flex gap-2">
            <button className={`${BTN_DARK} h-10 px-4 text-[13px]`} disabled={busy} onClick={save}>
              Guardar cambios
            </button>
            <button className={`${BTN} h-10 px-4 text-[13px]`} onClick={onBack}>
              Cancelar
            </button>
          </div>

          <div className="space-y-1 pt-2">
            <p className="text-[11px] uppercase tracking-[.08em] text-neutral-500">Medicación</p>
            {ficha.medications.length === 0 && (
              <p className="text-[12px] text-muted">Sin medicación registrada.</p>
            )}
            {ficha.medications.map((m) => (
              <div key={m.id} className="flex items-center justify-between border-b border-neutral-800 py-2.5">
                <span className="text-[14px] text-ink">
                  {m.name} <span className="text-muted">{m.dose}</span>
                  {m.chronic && (
                    <span className="ml-1.5 rounded-full bg-neutral-900 px-2 py-0.5 text-[10px] font-medium text-muted">
                      crónica
                    </span>
                  )}
                  <span className="ml-1.5 text-[10px] text-neutral-500">últ. {fmtDateTime(`${m.lastPrescribed}T12:00:00`).replace(/,.*/, "")}</span>
                </span>
                <button
                  className="text-[11px] font-medium text-neutral-300 hover:opacity-80"
                  onClick={() => medApi(`/api/patients/${patientId}/medications/${m.id}`, "DELETE")}
                >
                  quitar
                </button>
              </div>
            ))}
            <AddMedRow onAdd={(body) => medApi(`/api/patients/${patientId}/medications`, "POST", body)} />
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Shown once, right after an alta, on the ficha we just created. Sends the
 * same "Olvidé mi PIN" flow the person would trigger themselves, so the
 * staff doesn't have to explain how to log in by word of mouth.
 */
function AccessInstructionsPrompt({ dni }: { dni: string }) {
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [msg, setMsg] = useState("");

  async function send() {
    setStatus("sending");
    try {
      const r = await fetch("/api/auth/pin-reset/request", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ dni }),
      });
      const d = await r.json();
      setMsg(d.message ?? (d.ok ? "Instructivo enviado." : d.error ?? "No se pudo enviar."));
      setStatus(d.ok ? "sent" : "error");
    } catch {
      setMsg("No se pudo enviar.");
      setStatus("error");
    }
  }

  if (status === "sent") {
    return <p className="rounded-md border border-hairline bg-canvas px-3 py-2 text-[12px] text-ink">{msg}</p>;
  }

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-hairline bg-canvas px-3 py-2">
      <span className="text-[12px] text-ink">Ficha creada. ¿Le avisamos ahora cómo entrar?</span>
      <button className={BTN} disabled={status === "sending"} onClick={send}>
        {status === "sending" ? "Enviando…" : "Enviar instructivo de acceso ahora"}
      </button>
      {status === "error" && <span className="text-[12px] text-neutral-200">{msg}</span>}
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  type,
  max,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  max?: string;
}) {
  return (
    <label className="space-y-1">
      <span className={LABEL}>{label}</span>
      <input type={type ?? "text"} value={value} onChange={(e) => onChange(e.target.value)} max={max} className={FIELD} />
    </label>
  );
}

function ChipEditor({
  label,
  items,
  onChange,
}: {
  label: string;
  items: string[];
  onChange: (v: string[]) => void;
}) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const v = draft.trim();
    if (v && !items.includes(v)) onChange([...items, v]);
    setDraft("");
  };
  return (
    <div className="space-y-1.5">
      <p className={LABEL}>{label}</p>
      <div className="flex flex-wrap gap-1.5">
        {items.map((it) => (
          <span
            key={it}
            className="flex items-center gap-1 rounded-full border border-hairline px-2.5 py-1 text-[12px] text-ink"
          >
            {it}
            <button
              className="text-muted hover:text-ink"
              onClick={() => onChange(items.filter((x) => x !== it))}
              aria-label={`Quitar ${it}`}
            >
              ✕
            </button>
          </span>
        ))}
      </div>
      <input
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === ",") {
            e.preventDefault();
            add();
          }
        }}
        onBlur={add}
        placeholder={`Agregar y Enter`}
        className={FIELD}
      />
    </div>
  );
}

function AddMedRow({ onAdd }: { onAdd: (body: { name: string; dose: string; chronic: boolean }) => void }) {
  const [name, setName] = useState("");
  const [dose, setDose] = useState("");
  const [chronic, setChronic] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-hairline px-3 py-2">
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Medicamento" className={`${FIELD} max-w-[10rem]`} />
      <input value={dose} onChange={(e) => setDose(e.target.value)} placeholder="Dosis" className={`${FIELD} max-w-[9rem]`} />
      <label className="flex items-center gap-1 text-[12px] text-muted">
        <input type="checkbox" checked={chronic} onChange={(e) => setChronic(e.target.checked)} />
        crónica
      </label>
      <button
        className={BTN_DARK}
        disabled={!name.trim() || !dose.trim()}
        onClick={() => {
          onAdd({ name: name.trim(), dose: dose.trim(), chronic });
          setName("");
          setDose("");
          setChronic(false);
        }}
      >
        Agregar
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Historia clínica: cada consulta firmada queda guardada como la ficha de esa visita
// ---------------------------------------------------------------------------

type VisitNote = { motivo: string; subjetivo: string; examen: string; plan: string };
type Visit = {
  id: string;
  signedAt: string;
  providerName: string;
  reason: string;
  note: VisitNote | null;
  executed: string[];
  durationSeconds: number;
  transcript?: { speaker: string; text: string }[];
};

const NOTE_LABELS: { key: keyof VisitNote; label: string }[] = [
  { key: "motivo", label: "Motivo de consulta" },
  { key: "subjetivo", label: "Subjetivo" },
  { key: "examen", label: "Examen físico" },
  { key: "plan", label: "Plan" },
];

const fmtVisit = (iso: string) => {
  const d = new Date(iso.includes("T") || iso.includes("Z") ? iso : iso.replace(" ", "T"));
  const date = d.toLocaleDateString("es-AR", { weekday: "short", day: "numeric", month: "short", year: "numeric" }).replace(".", "");
  const time = d.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", hour12: false });
  return { date: date.charAt(0).toUpperCase() + date.slice(1), time };
};
const minutes = (s: number) => (s > 0 ? `${Math.max(1, Math.round(s / 60))} min` : "");

function NoteSections({ note }: { note: VisitNote | null }) {
  if (!note) return <p className="text-[13px] text-neutral-400">Esta consulta no tiene nota clínica.</p>;
  return (
    <div className="flex flex-col">
      {NOTE_LABELS.map(({ key, label }) => (
        <div key={key} className="border-b border-neutral-800 py-3">
          <span className="text-[11px] uppercase tracking-[.08em] text-neutral-500">{label}</span>
          <p className="mt-1 whitespace-pre-wrap text-[14px] leading-[1.55]">{note[key] || "—"}</p>
        </div>
      ))}
    </div>
  );
}

function Executed({ items }: { items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div className="flex flex-col">
      <span className="text-[11px] uppercase tracking-[.08em] text-neutral-500">Lo que se hizo</span>
      {items.map((t) => (
        <div key={t} className="grid grid-cols-[18px_1fr_auto] items-center gap-3 border-b border-neutral-800 py-2.5 text-[13.5px]">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M5 12l4 4 10-10" />
          </svg>
          <span>{t}</span>
          <Pill className="!border-accent !text-fg">Hecho</Pill>
        </div>
      ))}
    </div>
  );
}

function HistoriaClinica({ visits, patientId, onOpen }: { visits: Visit[] | null; patientId: string; onOpen: (id: string) => void }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [transcripts, setTranscripts] = useState<Record<string, { speaker: string; text: string }[]>>({});
  const shownId = openId ?? visits?.[0]?.id ?? null;

  async function loadTranscript(id: string) {
    if (transcripts[id]) {
      setTranscripts((t) => {
        const next = { ...t };
        delete next[id];
        return next;
      });
      return;
    }
    try {
      const d = await fetch(`/api/patients/${patientId}/consultations/${id}`, { cache: "no-store" }).then((r) => r.json());
      if (d.ok) setTranscripts((t) => ({ ...t, [id]: d.visit.transcript ?? [] }));
    } catch {
      /* ignore */
    }
  }

  if (visits === null) return <p className="text-[13px] text-muted">Cargando historia clínica…</p>;
  if (visits.length === 0) {
    return (
      <p className="max-w-md text-[13.5px] leading-normal text-neutral-400">
        Todavía no hay consultas firmadas con este paciente. Cada consulta que firmes queda guardada acá, con su nota y lo que se hizo.
      </p>
    );
  }
  return (
    <div className="flex max-w-[820px] flex-col gap-3">
      <p className="text-[11px] uppercase tracking-[.08em] text-neutral-500">
        {visits.length} {visits.length === 1 ? "visita" : "visitas"} · cada consulta firmada queda guardada acá
      </p>
      {visits.map((v, i) => {
        const { date, time } = fmtVisit(v.signedAt);
        const open = v.id === shownId;
        const summary = v.note ? [v.note.subjetivo, v.note.plan].filter(Boolean).join(" ") : "";
        return (
          <article
            key={v.id}
            className={`cl-stagger flex flex-col gap-2.5 rounded-lg border bg-surface p-4 light:rounded-[14px] light:border-transparent ${open ? "border-neutral-600" : "border-neutral-800"}`}
            style={{ "--i": Math.min(i, 8) } as React.CSSProperties}
          >
            <button className="flex flex-wrap items-baseline justify-between gap-3 text-left" onClick={() => setOpenId(open ? "" : v.id)} aria-expanded={open}>
              <span>
                <span className="text-[14.5px] font-medium">
                  {date} · {time}
                </span>
                <span className="text-[13px] text-neutral-400"> · {v.providerName}</span>
              </span>
              <Pill>{v.reason}</Pill>
            </button>
            {!open && summary && <p className="line-clamp-2 text-[13.5px] leading-normal text-neutral-300">{summary}</p>}
            {open && (
              <>
                <NoteSections note={v.note} />
                <Executed items={v.executed} />
                {transcripts[v.id] && (
                  <div className="flex flex-col">
                    <span className="text-[11px] uppercase tracking-[.08em] text-neutral-500">Transcripción</span>
                    {transcripts[v.id].map((l, k) => (
                      <div key={k} className="grid grid-cols-[78px_1fr] gap-2.5 border-b border-neutral-800 py-2 text-[13.5px]">
                        <span className={`pt-[3px] text-[11px] uppercase tracking-[.06em] ${l.speaker === "medico" ? "text-fg" : "text-neutral-400"}`}>
                          {l.speaker === "medico" ? "Médico" : l.speaker === "paciente" ? "Paciente" : "···"}
                        </span>
                        <span className="leading-[1.55]">{l.text}</span>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[12px] text-neutral-500">
                Firmada {time}
                {minutes(v.durationSeconds) ? ` · ${minutes(v.durationSeconds)}` : ""}
              </span>
              <div className="flex gap-2">
                {open && (
                  <button className={`${BTN} h-7 text-[12px]`} onClick={() => loadTranscript(v.id)}>
                    {transcripts[v.id] ? "Ocultar transcripción" : "Ver transcripción"}
                  </button>
                )}
                <button className={`${BTN} h-7 text-[12px]`} onClick={() => onOpen(v.id)}>
                  Abrir ficha de la visita →
                </button>
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
}

function VisitSheet({ patientId, patientName, visitId, onBack }: { patientId: string; patientName: string; visitId: string; onBack: () => void }) {
  const [v, setV] = useState<Visit | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    fetch(`/api/patients/${patientId}/consultations/${visitId}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (!alive) return;
        if (d.ok) setV(d.visit);
        else setError(d.error ?? "No se pudo cargar la visita.");
      })
      .catch(() => alive && setError("No se pudo cargar la visita."));
    return () => {
      alive = false;
    };
  }, [patientId, visitId]);

  const when = v ? fmtVisit(v.signedAt) : null;
  return (
    <div className="flex max-w-[980px] flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <button className={`${BTN} h-7 text-[12px]`} onClick={onBack}>
          ← Historia clínica de {patientName}
        </button>
        <button className={`${BTN} h-7 text-[12px]`} onClick={() => window.print()}>
          Imprimir
        </button>
      </div>
      {error && <p className="text-[13px] text-neutral-200">{error}</p>}
      {!v && !error && <p className="text-[13px] text-muted">Cargando visita…</p>}
      {v && when && (
        <>
          <div>
            <span className="text-[11px] uppercase tracking-[.08em] text-neutral-500">Ficha de la visita</span>
            <h2 className="mt-1.5 font-display text-[26px] font-medium leading-tight tracking-[-.01em]">
              {when.date} · {when.time}
            </h2>
            <p className="mt-2 text-[14px] text-neutral-400">
              {v.providerName} · {v.reason}
              {minutes(v.durationSeconds) ? ` · ${minutes(v.durationSeconds)}` : ""}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Pill className="!border-accent !text-fg">Firmada {when.time}</Pill>
          </div>
          <div className="flex flex-wrap items-start gap-10">
            <div className="min-w-0 flex-[1.4_1_420px]">
              <h3 className="text-[11px] uppercase tracking-[.08em] text-neutral-500">Nota clínica</h3>
              <NoteSections note={v.note} />
            </div>
            <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-6">
              <Executed items={v.executed} />
              {v.transcript && v.transcript.length > 0 && (
                <div className="flex flex-col">
                  <span className="text-[11px] uppercase tracking-[.08em] text-neutral-500">Transcripción</span>
                  {v.transcript.map((l, k) => (
                    <div key={k} className="grid grid-cols-[78px_1fr] gap-2.5 border-b border-neutral-800 py-2 text-[13.5px]">
                      <span className={`pt-[3px] text-[11px] uppercase tracking-[.06em] ${l.speaker === "medico" ? "text-fg" : "text-neutral-400"}`}>
                        {l.speaker === "medico" ? "Médico" : l.speaker === "paciente" ? "Paciente" : "···"}
                      </span>
                      <span className="leading-[1.55]">{l.text}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
