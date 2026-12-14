"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { Actor } from "@/lib/domain/types";
import { BTN, BTN_DARK, FIELD } from "./system-shared";
import { SECTION_TITLE } from "./ui";
import { BIG, Field, MoreMenu, Page, Segmented, Switch } from "./page-ui";

export type CatalogKind = "consulta" | "tratamiento" | "producto";
export interface CatalogRow {
  id: string;
  kind: CatalogKind;
  name: string;
  amount: number;
  providerId: string | null;
  providerName: string | null;
  active: boolean;
  durationMinutes: number | null;
  patientBookable: boolean;
}
export interface CatalogResp {
  ok: boolean;
  error?: string;
  items: CatalogRow[];
  canEdit: boolean;
  roles: ("medico" | "recepcion")[];
  providers: { id: string; name: string }[];
}
interface Change {
  id: string;
  oldAmount: number | null;
  newAmount: number;
  changedByName: string;
  changedAt: string;
}

export const ars = (n: number) => `$${n.toLocaleString("es-AR")}`;
export const KIND_LABEL: Record<CatalogKind, string> = { consulta: "Consulta", tratamiento: "Práctica", producto: "Producto" };
/** "$22.000", "22000", "22.000,50" → 22000 (pesos enteros). */
export const parseArs = (s: string) => {
  const n = Number(s.replace(/[$\s.]/g, "").replace(/,\d*$/, ""));
  return Number.isInteger(n) && n >= 0 ? n : NaN;
};

export async function send(url: string, method: "POST" | "PATCH", body: object): Promise<{ ok: boolean; error?: string } & Record<string, unknown>> {
  try {
    const r = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return await r.json();
  } catch {
    return { ok: false, error: "No se pudo conectar." };
  }
}

// En angosto cada precio ocupa dos renglones (nombre y precio; duración, online y acciones).
const COLS = "flex flex-wrap items-center gap-x-3 gap-y-2 lg:grid lg:grid-cols-[minmax(0,1fr)_90px_100px_72px_130px]";

/** Una sola lista: lo que se cobra, cuánto dura y qué puede reservar el paciente solo. */
export function CatalogView({ actor }: { actor: Actor }) {
  const [data, setData] = useState<CatalogResp | null>(null);
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<CatalogKind | "todo">("todo");
  const [showInactive, setShowInactive] = useState(false);
  const [adding, setAdding] = useState(false);
  const [showPerms, setShowPerms] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    const d = (await fetch("/api/catalog?all=1", { cache: "no-store" }).then((r) => r.json())) as CatalogResp;
    setData(d);
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const done = (m: string) => {
    setMsg(m);
    void load();
  };

  const groups = useMemo(() => {
    if (!data?.ok) return [];
    const term = q.trim().toLowerCase();
    const items = data.items.filter(
      (i) => (showInactive || i.active) && (kind === "todo" || i.kind === kind) && (!term || i.name.toLowerCase().includes(term)),
    );
    const byKey = new Map<string, { title: string; items: CatalogRow[] }>();
    for (const i of items) {
      const k = i.providerId ?? "";
      if (!byKey.has(k)) byKey.set(k, { title: i.providerName ? `Solo ${i.providerName}` : "General del consultorio", items: [] });
      byKey.get(k)!.items.push(i);
    }
    return [...byKey.entries()].sort(([a], [b]) => (a === "" ? -1 : b === "" ? 1 : 0)).map(([, g]) => g);
  }, [data, q, kind, showInactive]);

  const isAdmin = Boolean(actor.activeOrg?.canAdmin);

  return (
    <Page
      title="Prácticas y productos"
      subtitle="Lo que se cobra y lo que se puede reservar online, en una sola lista."
      flash={msg}
      actions={
        <>
          {isAdmin && (
            <button type="button" className={`${BTN} ${BIG}`} onClick={() => setShowPerms((s) => !s)}>
              Quién puede editar
            </button>
          )}
          {data?.canEdit && (
            <button type="button" className={`${BTN_DARK} ${BIG}`} onClick={() => setAdding(true)}>
              Nuevo precio
            </button>
          )}
        </>
      }
    >
      {!data ? (
        <p className="text-[13px] text-neutral-500">Cargando…</p>
      ) : !data.ok ? (
        <p className="text-[13px] text-neutral-300">{data.error}</p>
      ) : (
        <>
          {!data.canEdit && <p className="text-[13px] text-neutral-400">Podés ver las prácticas y productos. Para cambiarlos, pedile a un administrador que te habilite.</p>}
          {showPerms && isAdmin && <PermsCard roles={data.roles} onDone={done} />}
          {adding && <NewCatalogItemForm providers={data.providers} onCancel={() => setAdding(false)} onDone={(m) => (setAdding(false), done(m))} />}

          <div className="flex flex-wrap items-center gap-3">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nombre" aria-label="Buscar por nombre" className={`${FIELD} max-w-[280px]`} />
            <Segmented
              label="Tipo"
              value={kind}
              options={[
                { value: "todo", label: "Todo" },
                { value: "consulta", label: "Consultas" },
                { value: "tratamiento", label: "Prácticas" },
                { value: "producto", label: "Productos" },
              ]}
              onChange={setKind}
            />
            <span className="flex-1" />
            <button type="button" aria-pressed={showInactive} className={`${BTN} ${showInactive ? "bg-accent-800!" : ""}`} onClick={() => setShowInactive((v) => !v)}>
              Ver dados de baja
            </button>
          </div>

          {groups.length === 0 && (
            <p className="text-[13px] text-neutral-400">
              {data.items.length === 0 ? "Todavía no hay prácticas ni productos cargados. Empezá por la consulta de cada profesional." : "Nada coincide."}
            </p>
          )}
          {groups.map((g) => (
            <section key={g.title}>
              <h3 className="mb-1 text-[14.5px] font-medium">{g.title}</h3>
              <div>
                  <div className={`hidden lg:grid lg:grid-cols-[minmax(0,1fr)_90px_100px_72px_130px] lg:gap-x-3 border-b border-neutral-800 py-2 ${SECTION_TITLE}`}>
                    <span>Nombre</span>
                    <span>Duración</span>
                    <span className="text-right">Precio</span>
                    <span className="text-center">Online</span>
                    <span />
                  </div>
                  {g.items.map((i) => (
                    <CatalogItemRow key={`${i.id}:${i.amount}:${i.name}:${i.active}:${i.durationMinutes}:${i.patientBookable}`} item={i} canEdit={data.canEdit} onDone={done} />
                  ))}
              </div>
            </section>
          ))}
          <p className="text-[12.5px] text-neutral-500">
            El precio de un profesional reemplaza al general en sus turnos. «Online» son las prácticas que el paciente puede elegir solo.
          </p>
        </>
      )}
    </Page>
  );
}

function CatalogItemRow({ item, canEdit, onDone }: { item: CatalogRow; canEdit: boolean; onDone: (m: string) => void }) {
  const [mode, setMode] = useState<"idle" | "edit" | "history">("idle");
  const [name, setName] = useState(item.name);
  const [amount, setAmount] = useState(String(item.amount));
  const initialMinutes = item.durationMinutes ? String(item.durationMinutes) : "";
  const [minutes, setMinutes] = useState(initialMinutes);
  const [history, setHistory] = useState<Change[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const bookable = item.kind !== "producto";

  async function save(body: object, okMsg: string) {
    setBusy(true);
    setError("");
    const r = await send(`/api/catalog/${item.id}`, "PATCH", body);
    setBusy(false);
    if (!r.ok) return setError(r.error ?? "No se pudo guardar.");
    setMode("idle");
    onDone(okMsg);
  }

  async function openHistory() {
    setMode("history");
    const d = await fetch(`/api/catalog/${item.id}/history`, { cache: "no-store" }).then((r) => r.json());
    setHistory(d.ok ? d.history : []);
  }

  const menu = [
    { label: "Historial", onClick: () => void openHistory() },
    ...(canEdit
      ? [
          item.active
            ? {
                label: "Dar de baja",
                disabled: busy,
                onClick: () => {
                  if (confirm(`¿Dar de baja "${item.name}"? Lo ya cobrado no cambia.`)) void save({ active: false }, "Dado de baja.");
                },
              }
            : { label: "Reactivar", disabled: busy, onClick: () => void save({ active: true }, "Reactivado.") },
        ]
      : []),
  ];

  return (
    <div className={`border-b border-neutral-800 py-2.5 ${item.active ? "" : "opacity-50"}`}>
      <div className={`${COLS} text-[14px]`}>
        <span className="min-w-0 basis-[60%] truncate max-lg:flex-1">{item.name}</span>
        <span className="text-[13px] tabular-nums text-neutral-500 max-lg:order-1">{!bookable ? "—" : item.durationMinutes ? `${item.durationMinutes} min` : "1 turno"}</span>
        <span className="text-right tabular-nums">{ars(item.amount)}</span>
        <span aria-hidden className="basis-full max-lg:block lg:hidden" />
        <span className="flex items-center justify-center gap-2 max-lg:order-1">
          {bookable && <span className="text-[12px] text-neutral-500 lg:hidden">Online</span>}
          {bookable ? (
            <Switch
              label={`Reservable online: ${item.name}`}
              checked={item.patientBookable}
              disabled={busy || !canEdit || !item.active}
              onChange={(on) => void save({ patientBookable: on }, on ? `«${item.name}» se puede reservar online.` : `«${item.name}» ya no se ofrece online.`)}
            />
          ) : (
            <span className="text-neutral-500 max-lg:hidden">—</span>
          )}
        </span>
        <span className="flex justify-end gap-1.5 max-lg:order-1 max-lg:ml-auto">
          {canEdit && item.active && (
            <button type="button" className={BTN} onClick={() => setMode("edit")}>
              Editar
            </button>
          )}
          <MoreMenu label={`Más acciones de ${item.name}`} items={menu} />
        </span>
      </div>
      {mode === "edit" && (
        <form
          className="mt-2.5 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const m = minutes.trim() === "" ? null : Number(minutes);
            if (m !== null && !Number.isInteger(m)) return setError("La duración son minutos enteros.");
            void save({ name, amount: parseArs(amount), ...(bookable ? { durationMinutes: m } : {}) }, `"${name.trim()}" actualizado.`);
          }}
        >
          <div className="min-w-[200px] flex-1">
            <Field label="Nombre" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="w-32">
            <Field label="Precio ($)" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="numeric" />
          </div>
          {bookable && (
            <div className="w-36">
              <Field label="Minutos (vacío: 1 turno)" type="number" min={5} max={480} step={5} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
            </div>
          )}
          <button type="submit" className={`${BTN_DARK} ${BIG}`} disabled={busy || !name.trim() || Number.isNaN(parseArs(amount))}>
            Guardar
          </button>
          <button
            type="button"
            className={`${BTN} ${BIG}`}
            onClick={() => (setMode("idle"), setName(item.name), setAmount(String(item.amount)), setMinutes(initialMinutes))}
          >
            Cancelar
          </button>
        </form>
      )}
      {mode === "history" && (
        <div className="mt-2 flex flex-col gap-1 text-[12.5px] text-neutral-400">
          {!history ? (
            <span>Cargando…</span>
          ) : history.length === 0 ? (
            <span>Sin cambios registrados.</span>
          ) : (
            history.map((h) => (
              <span key={h.id}>
                {h.changedAt.slice(0, 10).split("-").reverse().join("/")} · {h.oldAmount === null ? "alta" : `${ars(h.oldAmount)} →`}{" "}
                {ars(h.newAmount)} · {h.changedByName}
              </span>
            ))
          )}
          <button type="button" className="self-start text-[12px] text-neutral-500 hover:text-fg" onClick={() => setMode("idle")}>
            cerrar
          </button>
        </div>
      )}
      {error && <p className="mt-1 text-[12px] text-neutral-200">{error}</p>}
    </div>
  );
}

function NewCatalogItemForm({
  providers,
  onCancel,
  onDone,
}: {
  providers: { id: string; name: string }[];
  onCancel: () => void;
  onDone: (m: string) => void;
}) {
  const [kind, setKind] = useState<CatalogKind>("consulta");
  const [name, setName] = useState("Consulta");
  const [amount, setAmount] = useState("");
  const [providerId, setProviderId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const valid = name.trim() && !Number.isNaN(parseArs(amount)) && amount.trim();

  async function submit() {
    setBusy(true);
    setError("");
    const r = await send("/api/catalog", "POST", { kind, name, amount: parseArs(amount), providerId: providerId || undefined });
    setBusy(false);
    if (!r.ok) return setError(r.error ?? "No se pudo crear.");
    onDone(`"${name.trim()}" agregado.`);
  }

  return (
    <div className="flex flex-col gap-2.5 rounded-lg bg-surface p-4 shadow-sm">
      <h3 className="text-[14px] font-medium">Nuevo ítem</h3>
      <div className="grid gap-2 sm:grid-cols-2">
        <select
          value={kind}
          onChange={(e) => {
            const k = e.target.value as CatalogKind;
            setKind(k);
            if (k === "consulta" && !name.trim()) setName("Consulta");
            if (k !== "consulta" && name === "Consulta") setName("");
          }}
          className={FIELD}
        >
          <option value="consulta">Consulta</option>
          <option value="tratamiento">Práctica / tratamiento</option>
          <option value="producto">Producto (ej. una crema)</option>
        </select>
        <select value={providerId} onChange={(e) => setProviderId(e.target.value)} className={FIELD}>
          <option value="">General del consultorio</option>
          {providers.map((p) => (
            <option key={p.id} value={p.id}>
              Solo {p.name}
            </option>
          ))}
        </select>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nombre (ej. Crioterapia)" className={FIELD} />
        <input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Importe en pesos" inputMode="numeric" className={FIELD} />
      </div>
      <p className="text-[12px] text-neutral-500">El precio de un profesional pisa al general del consultorio para sus turnos.</p>
      <div className="flex gap-2">
        <button className={BTN_DARK} disabled={busy || !valid} onClick={submit}>
          Agregar
        </button>
        <button className={BTN} onClick={onCancel}>
          Cancelar
        </button>
      </div>
      {error && <p className="text-[12px] text-neutral-200">{error}</p>}
    </div>
  );
}

function PermsCard({ roles, onDone }: { roles: ("medico" | "recepcion")[]; onDone: (m: string) => void }) {
  const [sel, setSel] = useState(new Set(roles));
  const [busy, setBusy] = useState(false);
  const toggle = (r: "medico" | "recepcion") =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(r)) n.delete(r);
      else n.add(r);
      return n;
    });
  return (
    <div className="flex flex-col gap-2.5 rounded-lg bg-surface p-4 shadow-sm">
      <h3 className="text-[14px] font-medium">Quién puede editar prácticas y productos y cobros</h3>
      <p className="text-[12px] text-neutral-500">Además de los administradores: cargar y editar prácticas, productos y precios, corregir lo cobrado en una atención y anular ventas.</p>
      {(["recepcion", "medico"] as const).map((r) => (
        <label key={r} className="flex items-center gap-2 text-[13px]">
          <input type="checkbox" checked={sel.has(r)} onChange={() => toggle(r)} />
          {r === "recepcion" ? "Recepción" : "Médicos/as (solo lo suyo y lo general)"}
        </label>
      ))}
      <button
        className={`${BTN_DARK} self-start`}
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          const r = await send("/api/catalog/settings", "PATCH", { roles: [...sel] });
          setBusy(false);
          onDone(r.ok ? "Permisos guardados." : r.error ?? "No se pudo guardar.");
        }}
      >
        Guardar
      </button>
    </div>
  );
}
