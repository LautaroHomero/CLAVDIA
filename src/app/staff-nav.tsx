"use client";

import { useEffect, useState } from "react";
import {
  CalendarBlankIcon,
  CaretRightIcon,
  CaretUpDownIcon,
  ChatCircleIcon,
  CheckIcon,
  CubeIcon,
  FileTextIcon,
  FirstAidKitIcon,
  HouseIcon,
  MoneyIcon,
  TagIcon,
  UploadSimpleIcon,
  UserIcon,
  UsersIcon,
  type Icon,
} from "@phosphor-icons/react";
import type { Actor, OrgRef } from "@/lib/domain/types";
import { BIG, Field, useDismiss } from "./page-ui";
import { send } from "./catalog-view";
import { BTN, BTN_DARK } from "./system-shared";
import { initials, SECTION_TITLE, ThemeToggle, Wordmark } from "./ui";

// Navegación del equipo: menú lateral en pantallas anchas, barra inferior + «Más» en el celular.
// Arriba va el consultorio (dónde estás), abajo la cuenta (quién sos): son dos cosas distintas.

export type Section =
  | "hoy"
  | "chat"
  | "agenda"
  | "pacientes"
  | "consulta"
  | "caja"
  | "catalogo"
  | "stock"
  | "consultorio"
  | "equipo"
  | "importar"
  | "perfil"
  | "mas";

interface Entry {
  id: Section;
  label: string;
  hint: string;
  icon: Icon;
}

const E: Record<string, Entry> = {
  hoy: { id: "hoy", label: "Hoy", hint: "Lo que pasa ahora", icon: HouseIcon },
  chat: { id: "chat", label: "Chat", hint: "Hablarle a Klavdia", icon: ChatCircleIcon },
  agenda: { id: "agenda", label: "Agenda", hint: "Turnos", icon: CalendarBlankIcon },
  pacientes: { id: "pacientes", label: "Pacientes", hint: "Fichas", icon: UsersIcon },
  consulta: { id: "consulta", label: "Consulta", hint: "Historia clínica", icon: FileTextIcon },
  caja: { id: "caja", label: "Caja", hint: "Cobros del día", icon: MoneyIcon },
  catalogo: { id: "catalogo", label: "Prácticas y productos", hint: "Consultas, prácticas y productos", icon: TagIcon },
  stock: { id: "stock", label: "Stock", hint: "Insumos y vencimientos", icon: CubeIcon },
  consultorio: { id: "consultorio", label: "Datos y turnos online", hint: "Horarios, obras sociales, Mercado Pago", icon: FirstAidKitIcon },
  equipo: { id: "equipo", label: "Equipo", hint: "Personas y permisos", icon: UserIcon },
  importar: { id: "importar", label: "Importar datos", hint: "Pacientes desde otro sistema", icon: UploadSimpleIcon },
};

export function navFor(actor: Actor, aiEnabled: boolean) {
  const isMedico = actor.role === "medico";
  const isAdmin = Boolean(actor.activeOrg?.canAdmin);
  const day = [E.hoy, ...(aiEnabled ? [E.chat] : []), E.agenda, E.pacientes, ...(isMedico ? [E.consulta] : [])];
  const manage = [E.caja, E.catalogo, ...(isAdmin ? [E.stock] : [])];
  const office = [E.consultorio, ...(isAdmin ? [E.equipo, E.importar] : [])];
  // Celular: cuatro accesos y «Más» con el resto.
  const bar = [E.hoy, E.agenda, E.pacientes, isMedico ? E.consulta : aiEnabled ? E.chat : E.caja];
  return { day, manage, office, bar };
}

const roleLabel = (o: OrgRef) => [o.role === "medico" ? "Médico/a" : "Recepción", o.canAdmin ? "Admin" : ""].filter(Boolean).join(" · ");

const MENU_ITEM = "flex min-h-10 w-full items-center gap-2.5 rounded-md px-2.5 py-1 text-left text-[13.5px] transition-colors hover:bg-accent-900";
const SWITCHER =
  "flex min-h-12 w-full items-center gap-2.5 rounded-md border border-neutral-800 px-2 py-1.5 text-left transition-colors hover:bg-neutral-900 light:rounded-[14px] light:border-transparent light:bg-surface";

function Square({ name, active }: { name: string; active: boolean }) {
  return (
    <span className={`flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-md text-[12px] font-medium ${active ? "bg-fg text-bg" : "bg-accent-800 text-fg"}`}>
      {initials(name)}
    </span>
  );
}

function TwoLines({ title, sub }: { title: string; sub?: string }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col leading-snug">
      <span className="truncate text-[13.5px] font-medium">{title}</span>
      {sub && <span className="truncate text-[11.5px] text-neutral-500">{sub}</span>}
    </span>
  );
}

async function switchOrg(organizationId: string) {
  await send("/api/auth/switch-org", "POST", { organizationId });
  // Recarga completa: todo lo que está en pantalla es del consultorio anterior.
  window.location.reload();
}

/** Selector de consultorio: cambiar, ver sus datos o abrir otro. */
export function OrgSwitcher({ actor, city, onOpenData }: { actor: Actor; city: string; onOpenData: () => void }) {
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const ref = useDismiss<HTMLDivElement>(open, () => setOpen(false));
  const active = actor.activeOrg;
  if (!active) return null;

  return (
    <div ref={ref} className="relative">
      <button type="button" aria-label="Cambiar de consultorio" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} className={SWITCHER}>
        <Square name={active.name} active />
        <TwoLines title={active.name} sub={city || roleLabel(active)} />
        <CaretUpDownIcon size={14} className="shrink-0 text-neutral-500" />
      </button>
      {open && (
        <div role="menu" aria-label="Tus consultorios" className="absolute left-0 top-full z-40 mt-1 flex w-[280px] max-w-[calc(100vw-2rem)] animate-cl-in flex-col gap-0.5 rounded-xl bg-surface p-1.5 shadow-lg light:bg-bg">
          <span className={`${SECTION_TITLE} px-2.5 py-1.5`}>Tus consultorios</span>
          {actor.orgs.map((o) => (
            <button key={o.id} type="button" role="menuitem" onClick={() => (o.id === active.id ? setOpen(false) : void switchOrg(o.id))} className={`${MENU_ITEM} ${o.id === active.id ? "bg-accent-900" : ""}`}>
              <Square name={o.name} active={o.id === active.id} />
              <TwoLines title={o.name} sub={roleLabel(o)} />
              {o.id === active.id && <CheckIcon size={16} aria-label="Actual" />}
            </button>
          ))}
          <div className="my-1 border-t border-neutral-800" />
          <button type="button" role="menuitem" className={MENU_ITEM} onClick={() => (setOpen(false), onOpenData())}>
            Datos de este consultorio
          </button>
          <button type="button" role="menuitem" className={MENU_ITEM} onClick={() => (setOpen(false), setCreating(true))}>
            Crear otro consultorio
          </button>
        </div>
      )}
      {creating && <NewOrgDialog medico={Boolean(active.providerId)} current={active.name} onClose={() => setCreating(false)} />}
    </div>
  );
}

function NewOrgDialog({ medico, current, onClose }: { medico: boolean; current: string; onClose: () => void }) {
  const [f, setF] = useState({ name: "", address: "", city: "", phone: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <form
        role="dialog"
        aria-modal="true"
        aria-label="Crear otro consultorio"
        className="flex w-full max-w-[420px] animate-cl-in flex-col gap-3 rounded-xl bg-surface p-5 shadow-lg light:bg-bg"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          const r = await send("/api/organizations/mine", "POST", f);
          if (r.ok) return window.location.reload();
          setBusy(false);
          setError(r.error ?? "No se pudo crear.");
        }}
      >
        <h3 className="font-display text-[20px] font-medium">Crear otro consultorio</h3>
        <p className="text-[12.5px] text-neutral-400">
          Cambiás entre consultorios desde el menú de arriba a la izquierda. Quedás como administrador/a{medico ? ", con tu propia agenda" : ""} de este consultorio: tus pacientes y tu agenda de «{current}» no se mezclan.
        </p>
        <Field label="Nombre" value={f.name} onChange={set("name")} autoFocus required />
        <Field label="Dirección" value={f.address} onChange={set("address")} />
        <Field label="Ciudad" value={f.city} onChange={set("city")} />
        <Field label="Teléfono" value={f.phone} onChange={set("phone")} />
        {error && <p role="alert" className="text-[12.5px] text-neutral-200">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className={`${BTN} ${BIG}`} onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className={`${BTN_DARK} ${BIG}`} disabled={busy || !f.name.trim()}>
            Crear consultorio
          </button>
        </div>
      </form>
    </div>
  );
}

function AccountMenu({ actor, active, onProfile, onLogout }: { actor: Actor; active: boolean; onProfile: () => void; onLogout: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useDismiss<HTMLDivElement>(open, () => setOpen(false));
  const org = actor.activeOrg;
  const sub = org?.specialty ?? (org ? roleLabel(org) : "");
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label={`Mi cuenta: ${actor.name}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={`${SWITCHER} ${active ? "bg-accent-900" : ""}`}
      >
        <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full border border-neutral-800 text-[11.5px]">{initials(actor.name)}</span>
        <TwoLines title={actor.name} sub={sub} />
        <CaretUpDownIcon size={14} className="shrink-0 text-neutral-500" />
      </button>
      {open && (
        <div role="menu" aria-label="Mi cuenta" className="absolute bottom-full left-0 z-40 mb-1 flex w-[284px] animate-cl-in flex-col gap-0.5 rounded-xl bg-surface p-1.5 shadow-lg light:bg-bg">
          <span className="px-2.5 py-2">
            <TwoLines title={actor.name} sub={sub} />
          </span>
          <div className="border-t border-neutral-800" />
          <button type="button" role="menuitem" className={MENU_ITEM} onClick={() => (setOpen(false), onProfile())}>
            Mi perfil
          </button>
          <div className="flex items-center justify-between gap-3 px-2.5 py-1 text-[13.5px]">
            Tema
            <ThemeToggle compact />
          </div>
          <div className="border-t border-neutral-800" />
          <button type="button" role="menuitem" className={MENU_ITEM} onClick={onLogout}>
            Salir
          </button>
        </div>
      )}
    </div>
  );
}

export function Sidebar({
  actor,
  aiEnabled,
  section,
  pending,
  city,
  go,
  onLogout,
}: {
  actor: Actor;
  aiEnabled: boolean;
  section: Section;
  pending: number;
  city: string;
  go: (s: Section) => void;
  onLogout: () => void;
}) {
  const nav = navFor(actor, aiEnabled);
  const link = (e: Entry) => {
    const on = section === e.id;
    return (
      <button
        key={e.id}
        type="button"
        onClick={() => go(e.id)}
        aria-current={on ? "page" : undefined}
        className={`flex h-9 w-full shrink-0 items-center gap-2.5 rounded-md px-2.5 text-left text-[13.5px] transition-colors light:rounded-full ${
          on ? "bg-accent-800 font-medium text-fg" : "text-neutral-400 hover:bg-neutral-900 hover:text-fg"
        }`}
      >
        <e.icon size={16} />
        {e.label}
        {e.id === "hoy" && pending > 0 && (
          <span aria-label={`${pending} pendientes`} className="ml-auto flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-fg px-1.5 text-[11px] text-bg">
            {pending}
          </span>
        )}
      </button>
    );
  };
  return (
    <aside className="hidden w-[232px] shrink-0 flex-col gap-[18px] border-r border-neutral-800 bg-header px-3 pb-3 pt-[18px] text-fg md:flex">
      <button type="button" onClick={() => go("hoy")} aria-label="Klavdia — ir a Hoy" className="self-start px-2">
        <Wordmark size={17} />
      </button>
      <OrgSwitcher actor={actor} city={city} onOpenData={() => go("consultorio")} />
      <nav aria-label="Secciones" className="flex min-h-0 flex-1 flex-col gap-[18px] overflow-y-auto">
        <div className="flex flex-col gap-0.5">{nav.day.map(link)}</div>
        <div className="flex flex-col gap-0.5">
          <span className={`${SECTION_TITLE} px-2.5 pb-1`}>Gestión</span>
          {nav.manage.map(link)}
        </div>
        <div className="flex flex-col gap-0.5">
          <span className={`${SECTION_TITLE} px-2.5 pb-1`}>Consultorio</span>
          {nav.office.map(link)}
        </div>
      </nav>
      <AccountMenu actor={actor} active={section === "perfil"} onProfile={() => go("perfil")} onLogout={onLogout} />
    </aside>
  );
}

/** Celular: barra inferior (el pulgar llega). */
export function BottomBar({
  actor,
  aiEnabled,
  section,
  pending,
  go,
}: {
  actor: Actor;
  aiEnabled: boolean;
  section: Section;
  pending: number;
  go: (s: Section) => void;
}) {
  const { bar } = navFor(actor, aiEnabled);
  const items: { id: Section; label: string }[] = [...bar, { id: "mas", label: "Más" }];
  const current = bar.some((e) => e.id === section) ? section : "mas";
  return (
    <nav aria-label="Secciones" className="flex shrink-0 border-t border-neutral-800 bg-header text-fg md:hidden" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
      {items.map((t) => {
        const on = current === t.id;
        return (
          <button
            key={t.id}
            type="button"
            onClick={() => go(t.id)}
            aria-current={on ? "page" : undefined}
            className={`relative flex min-h-14 flex-1 items-center justify-center px-1 text-[13px] transition-colors ${on ? "font-semibold text-fg" : "text-neutral-400"}`}
          >
            {t.label}
            {t.id === "hoy" && pending > 0 && <span className="absolute right-[22%] top-3 h-1.5 w-1.5 animate-cl-ring rounded-full bg-accent" />}
            {on && <span className="absolute inset-x-4 top-0 h-[2px] rounded-full bg-fg" />}
          </button>
        );
      })}
    </nav>
  );
}

/** Celular: «Más» junta el consultorio, la gestión y la cuenta. */
export function MoreView({ actor, aiEnabled, city, go }: { actor: Actor; aiEnabled: boolean; city: string; go: (s: Section) => void }) {
  const nav = navFor(actor, aiEnabled);
  const inBar = new Set(nav.bar.map((e) => e.id));
  const groups = [
    { title: "Día a día", items: nav.day.filter((e) => !inBar.has(e.id)) },
    { title: "Gestión", items: nav.manage.filter((e) => !inBar.has(e.id)) },
    { title: "Consultorio", items: nav.office },
  ].filter((g) => g.items.length > 0);
  const row = (key: string, icon: React.ReactNode, title: string, hint: string, onClick: () => void) => (
    <button key={key} type="button" onClick={onClick} className={`${MENU_ITEM} min-h-[52px]`}>
      {icon}
      <TwoLines title={title} sub={hint} />
      <CaretRightIcon size={14} className="shrink-0 text-neutral-500" />
    </button>
  );
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 pt-5">
      <div className="mx-auto flex max-w-[480px] flex-col gap-4">
        <h2 className="font-display text-[22px] font-medium">Más</h2>
        <OrgSwitcher actor={actor} city={city} onOpenData={() => go("consultorio")} />
        {groups.map((g) => (
          <section key={g.title} className="flex flex-col">
            <h3 className={`${SECTION_TITLE} px-2.5 py-1.5`}>{g.title}</h3>
            {g.items.map((e) => row(e.id, <e.icon size={18} className="shrink-0" />, e.label, e.hint, () => go(e.id)))}
          </section>
        ))}
        <section className="flex flex-col">
          <h3 className={`${SECTION_TITLE} px-2.5 py-1.5`}>Tu cuenta</h3>
          {row("perfil", <UserIcon size={18} className="shrink-0" />, actor.name, "Mi perfil, tema y salir", () => go("perfil"))}
        </section>
      </div>
    </div>
  );
}
