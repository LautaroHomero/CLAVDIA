"use client";

import { useCallback, useEffect, useState } from "react";
import { SPECIALTIES } from "@/lib/domain/specialties";
import { BIG, MoreMenu, Page, Row } from "./page-ui";
import { send } from "./catalog-view";
import { ProviderScheduleCard } from "./schedule-editor";
import { BTN, BTN_DARK, CARD, FIELD } from "./system-shared";
import { initials, Pill } from "./ui";

interface ProviderInfo {
  id: string;
  name: string;
  specialty: string;
  roomLabel: string;
  active: boolean;
}

interface OrgMember {
  userId: string;
  name: string;
  email: string;
  role: "medico" | "recepcion";
  providerId?: string;
  specialty?: string;
  isAdmin: boolean;
}

interface Person {
  key: string;
  name: string;
  detail: string;
  member?: OrgMember;
  provider?: ProviderInfo;
}

/** Quién trabaja en el consultorio y con qué permisos (solo administradores). */
export function EquipoView({
  me,
  providers,
  flash,
  onDone,
}: {
  me: { userId: string };
  providers: ProviderInfo[];
  flash: string | null;
  onDone: (msg: string) => void;
}) {
  const [members, setMembers] = useState<OrgMember[] | null>(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    const d = await fetch("/api/organizations/members", { cache: "no-store" }).then((r) => r.json());
    if (d.ok) setMembers(d.members);
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const done = (msg: string) => {
    onDone(msg);
    void load();
  };

  const byId = new Map(providers.map((p) => [p.id, p]));
  const linked = new Set((members ?? []).map((m) => m.providerId));
  const people: Person[] = [
    ...(members ?? []).map((m) => {
      const provider = m.providerId ? byId.get(m.providerId) : undefined;
      return {
        key: m.userId,
        name: m.name,
        detail: m.role === "medico" ? [m.specialty ?? "Médico/a", provider?.roomLabel].filter(Boolean).join(" · ") : "Recepción",
        member: m,
        provider,
      };
    }),
    // Agendas sin cuenta asociada: igual se tienen que poder dar de baja.
    ...providers.filter((p) => !linked.has(p.id)).map((p) => ({ key: p.id, name: p.name, detail: `${p.specialty} · ${p.roomLabel}`, provider: p })),
  ];

  return (
    <Page
      title="Equipo"
      subtitle="Quién trabaja en el consultorio y con qué permisos."
      flash={flash}
      actions={
        <button type="button" className={`${BTN_DARK} ${BIG}`} onClick={() => setAdding(true)}>
          Agregar persona
        </button>
      }
    >
      {adding && <AddProfessional onDone={done} onClose={() => setAdding(false)} />}
      <section>
        {!members && <p className="text-[13px] text-neutral-500">Cargando…</p>}
        {members && people.map((p) => <PersonRow key={p.key} person={p} isMe={p.member?.userId === me.userId} onDone={done} />)}
      </section>
      <p className="text-[12.5px] text-neutral-500">
        Los administradores pueden sumar o dar de baja personas. Cada persona elige su contraseña al entrar por primera vez.
      </p>
      {members && providers.length === 0 && <OnboardingChecklist providers={0} />}
    </Page>
  );
}

function PersonRow({ person, isMe, onDone }: { person: Person; isMe: boolean; onDone: (msg: string) => void }) {
  const { member, provider } = person;
  const [showSchedule, setShowSchedule] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function patch(url: string, body: object) {
    setBusy(true);
    setError("");
    const r = await send(url, "PATCH", body);
    setBusy(false);
    if (!r.ok) return setError(r.error ?? "No se pudo actualizar.");
    onDone((r.message as string) ?? "Listo.");
  }

  const items = [
    ...(member
      ? [
          {
            label: member.isAdmin ? "Quitar admin" : "Hacer admin",
            disabled: busy,
            onClick: () => {
              if (member.isAdmin && isMe && !window.confirm("¿Quitarte a vos mismo/a como administrador/a?")) return;
              void patch("/api/organizations/members", { userId: member.userId, isAdmin: !member.isAdmin });
            },
          },
        ]
      : []),
    ...(provider
      ? [
          {
            label: provider.active ? "Dar de baja" : "Reactivar",
            disabled: busy,
            onClick: () => {
              if (provider.active && !window.confirm(`¿Dar de baja a ${provider.name}? Deja de recibir turnos nuevos; su historial no se toca.`)) return;
              void patch(`/api/professionals/${provider.id}`, { active: !provider.active });
            },
          },
        ]
      : []),
  ];

  return (
    <Row className={provider && !provider.active ? "opacity-70" : ""}>
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-neutral-800 text-[12px] text-neutral-400">{initials(person.name)}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate">
          {person.name}
          {isMe && <span className="ml-1.5 text-[12px] text-neutral-500">(vos)</span>}
        </span>
        <span className="block truncate text-[12.5px] text-neutral-500">{person.detail}</span>
      </span>
      {provider && !provider.active && <Pill>De baja</Pill>}
      {member?.isAdmin && <Pill className="!border-accent !text-fg">Admin</Pill>}
      {provider && (
        <button type="button" className={BTN} onClick={() => setShowSchedule((v) => !v)}>
          {showSchedule ? "Ocultar horario" : "Horario"}
        </button>
      )}
      {items.length > 0 && <MoreMenu label={`Más acciones de ${person.name}`} items={items} />}
      {error && <p className="basis-full text-[12px] text-neutral-200">{error}</p>}
      {showSchedule && provider && (
        <div className="basis-full">
          <ProviderScheduleCard providerId={provider.id} canEdit onDone={onDone} startOpen />
        </div>
      )}
    </Row>
  );
}

const OTHER = "__other__";

/** Secretaría / founder: add a team member (secretaría or professional) to the active org. */
function AddProfessional({ onDone, onClose }: { onDone: (msg: string) => void; onClose: () => void }) {
  const [role, setRole] = useState<"medico" | "recepcion">("medico");
  const [f, setF] = useState({ dni: "", name: "", email: "", phone: "", specialty: "", specialtyOther: "", roomLabel: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setF({ ...f, [k]: e.target.value });

  const specialty = f.specialty === OTHER ? f.specialtyOther.trim() : f.specialty;
  // DNI alone is enough for someone already in the system; the server asks for
  // the rest only when the person is new.
  const ready = f.dni.replace(/\D/g, "").length >= 7;

  function reset() {
    setF({ dni: "", name: "", email: "", phone: "", specialty: "", specialtyOther: "", roomLabel: "" });
    setRole("medico");
  }

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/professionals", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          role,
          dni: f.dni.trim(),
          name: f.name.trim() || undefined,
          email: f.email.trim() || undefined,
          phone: f.phone.trim() || undefined,
          specialty: role === "medico" ? specialty || undefined : undefined,
          roomLabel: role === "medico" ? f.roomLabel.trim() || undefined : undefined,
        }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) {
        setError(d.error ?? "No se pudo dar de alta.");
        return;
      }
      reset();
      onClose();
      onDone(d.message ?? "Alta realizada.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid max-w-2xl gap-4 rounded-lg border border-neutral-800 bg-surface p-5 sm:grid-cols-2 light:rounded-[14px] light:border-transparent">
      <div className="flex items-center justify-between sm:col-span-2">
        <h3 className="font-display text-[20px] font-medium leading-tight tracking-[-.01em]">Nueva persona</h3>
        <button className={`${BTN} h-7 text-[12px]`} onClick={onClose}>
          Cerrar
        </button>
      </div>

      <div className="flex w-fit rounded-md border border-neutral-800 p-0.5 text-[12.5px] sm:col-span-2">
        {(
          [
            ["medico", "Profesional"],
            ["recepcion", "Secretaría"],
          ] as const
        ).map(([v, label]) => (
          <button
            key={v}
            onClick={() => setRole(v)}
            className={`rounded-[6px] px-3 py-1.5 transition-colors ${
              role === v ? "bg-accent-800 text-fg" : "text-neutral-400 hover:text-fg"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <label className="block space-y-1.5"><span className="text-[12px] text-neutral-500">DNI</span><input value={f.dni} onChange={set("dni")} className={FIELD} /></label>
      <p className="text-[12px] text-neutral-500 sm:col-span-2">
        Si ya está en el sistema, con el DNI alcanza. Si es nuevo/a, completá también:
      </p>
      <label className="block space-y-1.5">
        <span className="text-[12px] text-neutral-500">{role === "medico" ? "Nombre con título (Dra. Laura Gómez)" : "Nombre y apellido"}</span>
        <input value={f.name} onChange={set("name")} className={FIELD} />
      </label>
      <label className="block space-y-1.5"><span className="text-[12px] text-neutral-500">Email para ingresar / recuperar la contraseña</span><input type="email" value={f.email} onChange={set("email")} className={FIELD} /></label>
      <label className="block space-y-1.5"><span className="text-[12px] text-neutral-500">Teléfono</span><input value={f.phone} onChange={set("phone")} className={FIELD} /></label>

      {role === "medico" && (
        <>
          <label className="block space-y-1.5">
          <span className="text-[12px] text-neutral-500">Tipo de profesional</span>
          <select value={f.specialty} onChange={set("specialty")} className={FIELD}>
            <option value="">Tipo de profesional…</option>
            {SPECIALTIES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
            <option value={OTHER}>Otra…</option>
          </select>
          </label>
          {f.specialty === OTHER && (
            <input
              value={f.specialtyOther}
              onChange={set("specialtyOther")}
              placeholder="Especificá la especialidad / profesión"
              className={FIELD}
            />
          )}
          <label className="block space-y-1.5"><span className="text-[12px] text-neutral-500">Consultorio / box (opcional)</span><input value={f.roomLabel} onChange={set("roomLabel")} className={FIELD} /></label>
        </>
      )}

      <p className="text-[12px] text-neutral-500 sm:col-span-2">
        La persona entra con su DNI o email y “Olvidé mi contraseña” para elegir la suya.
      </p>
      <div className="sm:col-span-2">
        <button className={`${BTN_DARK} h-10 px-4 text-[13px]`} disabled={busy || !ready} onClick={submit}>
          Dar de alta
        </button>
      </div>
      {error && <p className="text-[12px] text-neutral-200">{error}</p>}
    </div>
  );
}

/** Shown right after a consultorio is created, while there are no professionals yet. */
const ONBOARDING_HIDDEN_KEY = "clavdia_onboarding_hidden";

/** Guía de primeros pasos: avanza sola con lo que ya está cargado y se puede ocultar. */
function OnboardingChecklist({ providers }: { providers: number }) {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => {
      try {
        setHidden(localStorage.getItem(ONBOARDING_HIDDEN_KEY) === "1");
      } catch {
        /* ignore */
      }
    }, 0);
    return () => clearTimeout(id);
  }, []);
  if (hidden) return null;
  const items: { label: string; done: boolean }[] = [
    { label: "Crear el consultorio", done: true },
    { label: "Agregá tus profesionales (o pedíselo al chat)", done: providers > 0 },
    { label: "Revisá dirección y horarios en Datos y turnos online", done: false },
    { label: "Cargá pacientes desde Pacientes o el chat", done: false },
    { label: "Cada profesional carga sus prácticas y precios y su política de cambios de turno", done: false },
  ];
  const doneCount = items.filter((i) => i.done).length;
  return (
    <aside className={`${CARD} gap-2 p-6`}>
      <div className="flex items-baseline justify-between">
        <h3 className="font-display text-[20px] font-medium leading-tight tracking-[-.01em]">Primeros pasos</h3>
        <span className="text-[13px] tabular-nums text-neutral-400">
          {doneCount} de {items.length}
        </span>
      </div>
      <div className="my-2 h-1 overflow-hidden rounded-full bg-hairline" role="img" aria-label={`${doneCount} de ${items.length} pasos`}>
        <div className="h-full origin-left bg-fg transition-transform duration-700" style={{ width: `${(doneCount / items.length) * 100}%` }} />
      </div>
      <ul className="flex flex-col">
        {items.map((it) => (
          <li key={it.label} className="flex items-center gap-3.5 border-b border-neutral-800 py-3 text-[14.5px] last:border-b-0">
            <span
              aria-hidden
              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-[1.5px] ${it.done ? "border-fg bg-fg text-bg" : "border-neutral-600"}`}
            >
              {it.done && (
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className="cl-check">
                  <path pathLength={1} d="M5 12l4 4 10-10" />
                </svg>
              )}
            </span>
            <span className={it.done ? "text-neutral-500 line-through" : ""}>{it.label}</span>
          </li>
        ))}
      </ul>
      <button
        className="self-start text-[12.5px] text-neutral-400 hover:text-fg"
        onClick={() => {
          try {
            localStorage.setItem(ONBOARDING_HIDDEN_KEY, "1");
          } catch {
            /* ignore */
          }
          setHidden(true);
        }}
      >
        Ocultar esta guía
      </button>
    </aside>
  );
}
