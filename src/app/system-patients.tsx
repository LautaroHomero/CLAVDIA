"use client";

import { useEffect, useState } from "react";
import { BTN, BTN_DARK, FIELD, fmtDateTime, localToday, NewPatientForm } from "./system-shared";
import { INSURER_LIST, InsurerDatalist } from "./insurer-datalist";
import { ImportedHistoria } from "./import-historia";
import { ProgressTab } from "./progress-tab";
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
  /** La obra social sin el plan, para editarlos por separado. */
  insurer: string;
  insurancePlan: string;
  insuranceMember: string;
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
  lastVisit: string;
}

export function PatientsPanel({
  onDone,
  canSeeNotes = false,
  initialPatientId = null,
  onNewConsulta,
}: {
  onDone: (msg: string) => void;
  canSeeNotes?: boolean;
  /** Médico/a: abre la consulta de este paciente (usa el turno de hoy si tiene uno). */
  onNewConsulta?: (patientId: string) => void;
  initialPatientId?: string | null;
}) {
  const [view, setView] = useState<"browse" | "new">("browse");
  const [openId, setOpenId] = useState<string | null>(initialPatientId);
  const [freshDni, setFreshDni] = useState<string | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  // La pestaña de fotos necesita todo el ancho: se esconde la lista mientras está abierta.
  const [wide, setWide] = useState(false);

  const split = Boolean(openId) || view === "new";
  return (
    <div className={split ? (wide && openId ? "grid gap-10" : "grid gap-10 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]") : "space-y-3"}>
      <div className={`min-w-0 space-y-3 ${split ? "hidden lg:block" : ""} ${wide && openId ? "lg:hidden" : ""}`}>
        <div className="flex items-center justify-between gap-3">
          <p className="min-w-0 text-[14px] text-neutral-400">
            {total === null ? "Una ficha por persona" : `${total} paciente${total === 1 ? "" : "s"} · una ficha por persona`}
          </p>
          <button className={BTN_DARK} onClick={() => setView(view === "new" ? "browse" : "new")}>
            {view === "new" ? "Cerrar" : "+ Nuevo paciente"}
          </button>
        </div>
        <BrowsePatients onOpen={(id) => { setView("browse"); setWide(false); setOpenId(id); }} selectedId={openId} onTotal={setTotal} />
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
            onWide={setWide}
            onBack={() => {
              setOpenId(null);
              setWide(false);
              setFreshDni(null);
            }}
            onDone={onDone}
            onNewConsulta={onNewConsulta}
          />
        </div>
      )}
    </div>
  );
}

function BrowsePatients({
  onOpen,
  selectedId,
  onTotal,
}: {
  onOpen: (id: string) => void;
  selectedId?: string | null;
  onTotal: (n: number) => void;
}) {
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
          const count = d.count ?? (d.matches?.length ?? 0);
          setTotal(count);
          onTotal(count);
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
  }, [query, onTotal]);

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
          {filtering && (
            <p className="text-[11px] text-muted">
              {hits.length} de {total} paciente{total === 1 ? "" : "s"}
            </p>
          )}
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
                  selectedId === h.patientId ? "cl-row-sel rounded-md bg-surface pr-3" : ""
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
                {h.lastVisit && <span className="ml-auto shrink-0 text-[12.5px] text-neutral-400">{h.lastVisit}</span>}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

const LABEL = "text-[12px] text-neutral-500";

/** Edad cumplida a partir de "AAAA-MM-DD"; null si la fecha falta o no es válida. */
function ageOf(dob: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}/.test(dob)) return null;
  const today = localToday();
  const years = Number(today.slice(0, 4)) - Number(dob.slice(0, 4)) - (today.slice(5, 10) < dob.slice(5, 10) ? 1 : 0);
  return years >= 0 ? years : null;
}

function FichaEditor({
  patientId,
  canSeeNotes,
  freshlyCreatedDni,
  onBack,
  onWide,
  onDone,
  onNewConsulta,
}: {
  onWide?: (wide: boolean) => void;
  onNewConsulta?: (patientId: string) => void;
  patientId: string;
  /** Solo el/la médica ve la historia clínica (notas de sus consultas firmadas). */
  canSeeNotes: boolean;
  /** DNI of a ficha we just created, so we can offer to send the access instructions. */
  freshlyCreatedDni?: string | null;
  onBack: () => void;
  onDone: (msg: string) => void;
}) {
  const [ficha, setFicha] = useState<Ficha | null>(null);
  const [tab, setTab] = useState<"datos" | "historia" | "medicacion" | "estudios" | "fotos">("datos");
  const [visits, setVisits] = useState<Visit[] | null>(null);
  const [openVisit, setOpenVisit] = useState<string | null>(null);
  // Mientras se importa una historia de otro sistema, el panel ocupa el lugar de las consultas.
  const [importingHist, setImportingHist] = useState(false);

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
  const [studies, setStudies] = useState<Study[] | null>(null);
  useEffect(() => {
    if (!canSeeNotes) return;
    let alive = true;
    fetch(`/api/patients/${patientId}/studies`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => alive && d.ok && setStudies(d.studies))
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
          coverage: ficha.insurer,
          insurancePlan: ficha.insurancePlan,
          insuranceMember: ficha.insuranceMember,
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
    return (
      <VisitSheet
        patientId={patientId}
        patientName={ficha.fullName}
        allergies={ficha.allergies}
        conditions={ficha.activeConditions}
        visitId={openVisit}
        onBack={() => setOpenVisit(null)}
      />
    );
  }

  return (
    <div className="space-y-3">
      <button className="text-[12px] font-medium text-muted hover:text-ink" onClick={onBack}>
        ← volver a pacientes
      </button>

      {freshlyCreatedDni && ficha?.dni === freshlyCreatedDni && <AccessInstructionsPrompt dni={freshlyCreatedDni} />}

      {error && <p className="text-[12px] text-neutral-200">{error}</p>}
      {ficha && (
        <div className="flex flex-wrap items-center gap-3.5 pb-1">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-neutral-800 text-[14px] text-neutral-400">
            {initials(ficha.fullName)}
          </span>
          <div className="min-w-0">
            <h2 className="truncate font-display text-[22px] font-medium leading-tight tracking-[-.01em]">{ficha.fullName}</h2>
            <span className="text-[13px] text-neutral-400">
              DNI {ficha.dni}
              {ageOf(ficha.dateOfBirth) !== null ? ` · ${ageOf(ficha.dateOfBirth)} años` : ""}
              {ficha.coverage ? ` · ${ficha.coverage}` : ""}
            </span>
          </div>
          <div className="ml-auto flex gap-2">
            {tab !== "datos" && (
              <button className={`${BTN} h-9 px-3.5 text-[13px]`} onClick={() => setTab("datos")}>
                Editar datos
              </button>
            )}
            {onNewConsulta && (
              <button className={`${BTN_DARK} h-9 px-3.5 text-[13px]`} onClick={() => onNewConsulta(patientId)}>
                Nueva consulta
              </button>
            )}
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
      {ficha && (
        <div className="flex w-fit flex-wrap rounded-md border border-neutral-800 p-0.5 text-[12.5px]" role="group" aria-label="Secciones de la ficha">
          {(
            [
              ["datos", "Datos", null],
              ...(canSeeNotes ? ([["historia", "Historia clínica", visits?.length ?? null]] as const) : []),
              ["medicacion", "Medicación", ficha.medications.length],
              ...(canSeeNotes ? ([["estudios", "Estudios", studies?.length ?? null]] as const) : []),
              ...(canSeeNotes ? ([["fotos", "Evolución con fotos", null]] as const) : []),
            ] as const
          ).map(([v, label, count]) => (
            <button
              key={v}
              onClick={() => {
                setTab(v);
                onWide?.(v === "fotos");
              }}
              aria-pressed={tab === v}
              className={`h-[34px] rounded-[6px] px-3.5 text-[13px] transition-colors ${tab === v ? "bg-accent-800 text-fg" : "text-neutral-400 hover:text-fg"}`}
            >
              {label}
              {count !== null && <span className="ml-1 text-neutral-500"> {count}</span>}
            </button>
          ))}
        </div>
      )}
      {!ficha ? (
        <p className="text-[13px] text-muted">Cargando ficha…</p>
      ) : tab === "historia" ? (
        <div className="flex flex-col gap-5">
          <ImportedHistoria patientId={patientId} patientName={ficha.fullName} patientDni={ficha.dni} onOpenChange={setImportingHist} />
          {!importingHist && <HistoriaClinica visits={visits} patientId={patientId} onOpen={setOpenVisit} />}
        </div>
      ) : tab === "estudios" ? (
        <Studies studies={studies} />
      ) : tab === "fotos" ? (
        <ProgressTab patientId={patientId} patientName={ficha.fullName} />
      ) : tab === "medicacion" ? (
          <div className="max-w-[820px] space-y-1">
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
      ) : (
        <div className="space-y-4">
          <InsurerDatalist />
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
            <Field label="Obra social o prepaga" value={ficha.insurer} onChange={(v) => upd("insurer", v)} list={INSURER_LIST} placeholder="Particular" />
            <div className="grid grid-cols-2 gap-4">
              <Field label="Plan" value={ficha.insurancePlan} onChange={(v) => upd("insurancePlan", v)} />
              <Field label="N° de afiliado" value={ficha.insuranceMember} onChange={(v) => upd("insuranceMember", v)} />
            </div>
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
        </div>
      )}
    </div>
  );
}

/**
 * Shown once, right after an alta, on the ficha we just created. Sends the
 * same "Olvidé mi contraseña" flow the person would trigger themselves, so the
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
  list,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  max?: string;
  list?: string;
  placeholder?: string;
}) {
  return (
    <label className="space-y-1">
      <span className={LABEL}>{label}</span>
      <input
        type={type ?? "text"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        max={max}
        list={list}
        placeholder={placeholder}
        className={FIELD}
      />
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
// Estudios pedidos
// ---------------------------------------------------------------------------

type Study = { id: string; createdAt: string; tests: string[]; indication: string; status: "ordered" | "resulted" };

function Studies({ studies }: { studies: Study[] | null }) {
  if (studies === null) return <p className="text-[13px] text-muted">Cargando estudios…</p>;
  if (studies.length === 0) {
    return (
      <p className="max-w-md text-[13.5px] leading-normal text-neutral-400">
        Todavía no le pediste estudios. Las órdenes que firmes en una consulta aparecen acá.
      </p>
    );
  }
  return (
    <div className="flex max-w-[820px] flex-col">
      {studies.map((s) => (
        <div key={s.id} className="flex flex-wrap items-start justify-between gap-3 border-b border-neutral-800 py-3">
          <div className="min-w-0">
            <p className="text-[14px]">{s.tests.join(", ") || "Orden de estudios"}</p>
            <p className="text-[12.5px] text-neutral-500">{[fmtVisit(s.createdAt).date, s.indication].filter(Boolean).join(" · ")}</p>
          </div>
          <Pill>{s.status === "resulted" ? "Con resultado" : "Pedido"}</Pill>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Historia clínica: cada consulta firmada queda guardada como la ficha de esa visita
// ---------------------------------------------------------------------------

type VisitNote = { motivo: string; subjetivo: string; antecedentes?: string; examen: string; diagnostico?: string; plan: string };
type Visit = {
  id: string;
  signedAt: string;
  providerName: string;
  reason: string;
  note: VisitNote | null;
  executed: string[];
  durationSeconds: number;
  transcript?: { speaker: string; text: string }[];
  /** Solo en la ficha de una visita. */
  specialty?: string;
  organization?: string;
  documents?: VisitDocument[];
};

type VisitDocument = { id: string; kind: "receta" | "orden" | "interconsulta" | "turno"; title: string; summary: string; detail: string[] };

function Documents({ items }: { items: VisitDocument[] }) {
  const [open, setOpen] = useState<string | null>(null);
  if (items.length === 0) return null;
  return (
    <div className="flex flex-col">
      <span className="text-[11px] uppercase tracking-[.08em] text-neutral-500">Receta, órdenes y turnos</span>
      {items.map((d) => (
        <div key={d.id} className="border-b border-neutral-800 py-2.5">
          <div className="flex items-center justify-between gap-3">
            <span className="min-w-0 text-[13.5px]">
              {d.title}
              {d.summary && <span className="text-neutral-400"> · {d.summary}</span>}
            </span>
            {d.detail.length > 0 && (
              <button className={`${BTN} h-7 shrink-0 text-[12px] print:hidden`} aria-expanded={open === d.id} onClick={() => setOpen(open === d.id ? null : d.id)}>
                {open === d.id ? "Ocultar" : "Ver"}
              </button>
            )}
          </div>
          {/* Al imprimir sale siempre el detalle. */}
          <div className={`mt-1.5 whitespace-pre-wrap text-[13px] leading-normal text-neutral-300 print:block ${open === d.id ? "" : "hidden"}`}>
            {d.detail.join("\n")}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Líneas del registro de la firma que no están ya como documento. */
function otherActions(v: Visit): string[] {
  const docs = v.documents ?? [];
  const hasAppointment = docs.some((d) => d.kind === "turno");
  return v.executed.filter(
    (line) => !(hasAppointment && line.startsWith("Turno reservado")) && !docs.some((d) => line.includes(d.id) && !line.startsWith("⚠")),
  );
}

const NOTE_LABELS: { key: keyof VisitNote; label: string; optional?: boolean }[] = [
  { key: "motivo", label: "Motivo de consulta" },
  { key: "subjetivo", label: "Subjetivo" },
  { key: "antecedentes", label: "Antecedentes", optional: true },
  { key: "examen", label: "Examen físico" },
  { key: "diagnostico", label: "Diagnóstico", optional: true },
  { key: "plan", label: "Plan" },
];

const fmtVisit = (iso: string) => {
  const d = new Date(iso.includes("T") || iso.includes("Z") ? iso : iso.replace(" ", "T"));
  const date = d.toLocaleDateString("es-AR", { weekday: "short", day: "numeric", month: "short", year: "numeric" }).replace(".", "");
  const time = d.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", hour12: false });
  return { date: date.charAt(0).toUpperCase() + date.slice(1), time };
};
/** "Jueves 12 de noviembre de 2026" (título de la ficha de una visita). */
const longDate = (iso: string) => {
  const d = new Date(iso.includes("T") || iso.includes("Z") ? iso : iso.replace(" ", "T"));
  const s = d.toLocaleDateString("es-AR", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).replace(",", "");
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const minutes = (s: number) => (s > 0 ? `${Math.max(1, Math.round(s / 60))} min` : "");

function NoteSections({ note }: { note: VisitNote | null }) {
  if (!note) return <p className="text-[13px] text-neutral-400">Esta consulta no tiene nota clínica.</p>;
  return (
    <div className="flex flex-col">
      {NOTE_LABELS.filter((l) => !l.optional || note[l.key]).map(({ key, label }) => (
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
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-[11px] uppercase tracking-[.08em] text-neutral-500">
          {visits.length} {visits.length === 1 ? "visita" : "visitas"} · cada consulta firmada queda guardada acá
        </p>
        <span className="shrink-0 text-[12.5px] text-neutral-400">Más recientes primero</span>
      </div>
      {visits.map((v, i) => {
        const { date, time } = fmtVisit(v.signedAt);
        const open = v.id === shownId;
        const summary = v.note ? [v.note.subjetivo, v.note.plan].filter(Boolean).join(" ") : "";
        return (
          <article
            key={v.id}
            className={`cl-stagger flex flex-col gap-2.5 rounded-lg border bg-surface p-4 light:rounded-[14px] light:border-transparent ${open ? "border-neutral-700" : "border-neutral-800"}`}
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
                {open && v.providerName ? `Firmada por ${v.providerName} · ${date.replace(/^\S+ /, "")}, ${time}` : `Firmada ${time}`}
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

function VisitSheet({
  patientId,
  patientName,
  allergies,
  conditions,
  visitId,
  onBack,
}: {
  patientId: string;
  patientName: string;
  allergies: string[];
  conditions: string[];
  visitId: string;
  onBack: () => void;
}) {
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
        <div className="flex gap-2">
          <a className={`${BTN} h-7 text-[12px]`} href={`/api/patients/${patientId}/consultations/${visitId}/pdf`} download>
            Descargar PDF
          </a>
          <button className={`${BTN} h-7 text-[12px]`} onClick={() => window.print()}>
            Imprimir
          </button>
        </div>
      </div>
      {error && <p className="text-[13px] text-neutral-200">{error}</p>}
      {!v && !error && <p className="text-[13px] text-muted">Cargando visita…</p>}
      {v && when && (
        <>
          <div>
            <span className="text-[11px] uppercase tracking-[.08em] text-neutral-500">Ficha de la visita</span>
            <h2 className="mt-1.5 font-display text-[26px] font-medium leading-tight tracking-[-.01em]">
              {longDate(v.signedAt)} · {when.time}
            </h2>
            <p className="mt-2 text-[14px] text-neutral-400">
              {[v.providerName, v.specialty, v.organization, v.reason].filter(Boolean).join(" · ")}
              {minutes(v.durationSeconds) ? ` · ${minutes(v.durationSeconds)}` : ""}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Pill className="!border-accent !text-fg">Firmada {when.time}</Pill>
            {allergies.map((a) => (
              <Pill key={`a-${a}`}>Alergia: {a}</Pill>
            ))}
            {conditions.map((c) => (
              <Pill key={`c-${c}`}>{c}</Pill>
            ))}
          </div>
          <div className="flex flex-wrap items-start gap-10">
            <div className="min-w-0 flex-[1.4_1_420px]">
              <h3 className="text-[11px] uppercase tracking-[.08em] text-neutral-500">Nota clínica</h3>
              <NoteSections note={v.note} />
            </div>
            <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-6">
              <Documents items={v.documents ?? []} />
              <Executed items={otherActions(v)} />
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
