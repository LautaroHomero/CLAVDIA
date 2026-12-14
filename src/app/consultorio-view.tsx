"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { Actor } from "@/lib/domain/types";
import { ChangeRequestsCard, type ChangeReq } from "./change-requests";
import { CobrosOnlinePanel } from "./cobros-online-panel";
import { BIG, Field, Page, Row, Section, Switch, Tabs } from "./page-ui";
import { ObrasSocialesTab } from "./obras-sociales-view";
import { send } from "./catalog-view";
import { ProviderScheduleCard } from "./schedule-editor";
import { BTN, BTN_DARK, DurationStatsCard } from "./system-shared";
import { initials } from "./ui";

type Tab = "datos" | "horarios" | "obras" | "online" | "cobros";
const TABS: { id: Tab; label: string }[] = [
  { id: "datos", label: "Datos" },
  { id: "horarios", label: "Horarios del equipo" },
  { id: "obras", label: "Obras sociales" },
  { id: "online", label: "Turnos online" },
  { id: "cobros", label: "Cobros online" },
];

interface OrgData {
  name: string;
  address: string;
  city: string;
  phone: string;
  hours: string;
}

/** Todo lo del consultorio activo, en pestañas. */
export function ConsultorioView({
  actor,
  providers,
  changeRequests,
  flash,
  onDone,
  onOpenCatalog,
}: {
  actor: Actor;
  providers: { id: string; name: string; specialty: string; active: boolean }[];
  changeRequests: ChangeReq[];
  flash: string | null;
  onDone: (msg: string) => void;
  onOpenCatalog: () => void;
}) {
  const [tab, setTab] = useState<Tab>("datos");

  useEffect(() => {
    // Vuelta del OAuth de Mercado Pago: abre la pestaña de cobros (ahí se muestra el resultado).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (new URLSearchParams(window.location.search).has("mp")) setTab("cobros");
  }, []);

  return (
    <Page title={actor.activeOrg?.name ?? "Consultorio"} subtitle="Datos, horarios, obras sociales y turnos online del consultorio." flash={flash}>
      {actor.role === "recepcion" && <ChangeRequestsCard items={changeRequests} onDone={onDone} />}
      <Tabs value={tab} tabs={TABS} onChange={setTab} />
      <div>
        {tab === "datos" && <DatosTab onDone={onDone} />}
        {tab === "horarios" && <HorariosTab actor={actor} providers={providers} onDone={onDone} />}
        {tab === "obras" && <ObrasSocialesTab onDone={onDone} />}
        {tab === "online" && <OnlineTab onDone={onDone} onOpenCatalog={onOpenCatalog} />}
        {tab === "cobros" && <CobrosOnlinePanel onDone={onDone} />}
      </div>
    </Page>
  );
}

function DatosTab({ onDone }: { onDone: (msg: string) => void }) {
  const router = useRouter();
  const [saved, setSaved] = useState<OrgData | null>(null);
  const [f, setF] = useState<OrgData | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    fetch("/api/organizations/profile", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (!alive || !d.ok) return;
        setSaved(d.organization);
        setF(d.organization);
        setCanEdit(d.canEdit);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  if (!f || !saved) return <p className="py-4 text-[13px] text-neutral-500">Cargando…</p>;
  const set = (k: keyof OrgData) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const dirty = JSON.stringify(f) !== JSON.stringify(saved);

  return (
    <Section title="Cómo te encuentran" description="Esto es lo que ven tus pacientes al reservar.">
      <form
        className="flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          const r = await send("/api/organizations/profile", "PATCH", f);
          setBusy(false);
          if (!r.ok) return setError(r.error ?? "No se pudo guardar.");
          setSaved(f);
          onDone("Guardé los datos del consultorio.");
          router.refresh();
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Nombre" value={f.name} onChange={set("name")} disabled={!canEdit} required />
          <Field label="Teléfono" value={f.phone} onChange={set("phone")} disabled={!canEdit} />
          <Field label="Dirección" value={f.address} onChange={set("address")} disabled={!canEdit} />
          <Field label="Ciudad" value={f.city} onChange={set("city")} disabled={!canEdit} />
        </div>
        <Field label="Horario de atención" value={f.hours} onChange={set("hours")} disabled={!canEdit} />
        {error && <p role="alert" className="text-[12.5px] text-neutral-200">{error}</p>}
        {canEdit ? (
          <button type="submit" className={`${BTN_DARK} ${BIG} self-start`} disabled={busy || !dirty || !f.name.trim()}>
            Guardar cambios
          </button>
        ) : (
          <p className="text-[12.5px] text-neutral-500">Solo un administrador puede cambiar estos datos.</p>
        )}
      </form>
    </Section>
  );
}

function HorariosTab({
  actor,
  providers,
  onDone,
}: {
  actor: Actor;
  providers: { id: string; name: string; specialty: string; active: boolean }[];
  onDone: (msg: string) => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const active = providers.filter((p) => p.active);
  const canEdit = (id: string) => actor.role === "recepcion" || Boolean(actor.activeOrg?.canAdmin) || actor.activeOrg?.providerId === id;
  return (
    <div className="flex flex-col gap-4 pt-2">
      <div>
        {active.length === 0 && <p className="py-3 text-[13px] text-neutral-500">Todavía no hay profesionales en el consultorio.</p>}
        {active.map((p) => (
          <Row key={p.id}>
            <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full border border-neutral-800 text-[11.5px]">{initials(p.name)}</span>
            <span className="min-w-0 flex-1">
              {p.name}
              <span className="block text-[12.5px] text-neutral-500">{p.specialty}</span>
            </span>
            <button type="button" className={BTN} onClick={() => setOpenId(openId === p.id ? null : p.id)}>
              {openId === p.id ? "Listo" : canEdit(p.id) ? "Cambiar horario" : "Ver horario"}
            </button>
            {openId === p.id && (
              <div className="basis-full">
                <ProviderScheduleCard providerId={p.id} canEdit={canEdit(p.id)} onDone={onDone} startOpen />
              </div>
            )}
          </Row>
        ))}
      </div>
      <DurationStatsCard />
    </div>
  );
}

function OnlineTab({ onDone, onOpenCatalog }: { onDone: (msg: string) => void; onOpenCatalog: () => void }) {
  return (
    <>
      <BookingSection onDone={onDone} />
      <WhatsAppSection onDone={onDone} />
      <Section title="Qué pueden reservar" description="La duración y el precio de cada práctica se editan en Prácticas y productos.">
        <button type="button" className={`${BTN} ${BIG} self-start`} onClick={onOpenCatalog}>
          Ir a Prácticas y productos →
        </button>
      </Section>
    </>
  );
}

/** ¿Los pacientes reservan turnos por su cuenta? Lo ve todo el equipo; lo cambia quien administra. */
function BookingSection({ onDone }: { onDone: (msg: string) => void }) {
  const [state, setState] = useState<{ mode: "off" | "open"; canAdmin: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    fetch("/api/organizations/booking")
      .then((r) => r.json())
      .then((d) => alive && d.ok && setState({ mode: d.patientBooking, canAdmin: d.canAdmin }))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  if (!state) return null;
  const on = state.mode === "open";
  return (
    <Section title="Reserva por pacientes" description="Pueden pedir turno solos desde su celular.">
      <Row>
        <span className="min-w-0 flex-1">
          {on ? "Reserva online activada" : "Reserva online desactivada"}
          <span className="block text-[12.5px] text-neutral-500">
            {on ? "Se ofrecen los horarios libres de cada profesional." : "Solo recepción y los profesionales agendan."}
          </span>
        </span>
        <Switch
          label="Reserva online"
          checked={on}
          disabled={busy || !state.canAdmin}
          onChange={async (next) => {
            setBusy(true);
            setError("");
            const r = await send("/api/organizations/booking", "PATCH", { patientBooking: next ? "open" : "off" });
            setBusy(false);
            if (!r.ok) return setError(r.error ?? "No se pudo guardar.");
            setState({ ...state, mode: next ? "open" : "off" });
            onDone(next ? "Los pacientes ya pueden reservar solos." : "Los turnos los agenda solo recepción.");
          }}
        />
      </Row>
      {error && <p className="text-[12px] text-neutral-200">{error}</p>}
    </Section>
  );
}

/** Número de WhatsApp propio del consultorio: remitente de los avisos a sus pacientes. */
function WhatsAppSection({ onDone }: { onDone: (msg: string) => void }) {
  const [value, setValue] = useState<string | null>(null);
  const [saved, setSaved] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    fetch("/api/organizations/whatsapp")
      .then((r) => r.json())
      .then((d) => {
        if (!alive || !d.ok) return;
        setValue(d.whatsappFrom);
        setSaved(d.whatsappFrom);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  if (value === null) return null;
  return (
    <Section title="WhatsApp" description="Número desde el que salen confirmaciones y recordatorios.">
      {saved && !editing ? (
        <Row>
          <span className="min-w-0 flex-1 tabular-nums">{saved}</span>
          <button type="button" className={BTN} onClick={() => setEditing(true)}>
            Cambiar número
          </button>
        </Row>
      ) : (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            const r = await send("/api/organizations/whatsapp", "PATCH", { whatsappFrom: value });
            setBusy(false);
            if (!r.ok) return setError(r.error ?? "No se pudo guardar.");
            setValue(r.whatsappFrom as string);
            setSaved(r.whatsappFrom as string);
            setEditing(false);
            onDone((r.message as string) ?? "Listo.");
          }}
        >
          <div className="min-w-[220px] flex-1">
            <Field label="Número de WhatsApp" value={value} onChange={(e) => setValue(e.target.value)} placeholder="+54 9 11 5555 1234" />
          </div>
          <button type="submit" className={`${BTN_DARK} ${BIG}`} disabled={busy || value === saved}>
            Guardar
          </button>
          {saved && (
            <button type="button" className={`${BTN} ${BIG}`} onClick={() => (setValue(saved), setError(""), setEditing(false))}>
              Cancelar
            </button>
          )}
        </form>
      )}
      {error && <p className="text-[12px] text-neutral-200">{error}</p>}
    </Section>
  );
}
