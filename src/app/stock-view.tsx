"use client";

import { useMemo, useState } from "react";
import type { Actor } from "@/lib/domain/types";
import type { StockItem, StockOverview } from "@/lib/domain/stock";
import type { StockMovement } from "@/lib/db/stock-repo";
import { usePoll } from "./assistant/panels";
import { BTN, BTN_DARK, FIELD } from "./system-shared";
import { Pill, SECTION_TITLE } from "./ui";

type Filter = "todos" | "bajo" | "vence" | "vencido";
type Panel = { kind: "lote" | "descontar" | "editar"; itemId: string } | { kind: "nuevo" } | null;

const fmtDate = (ymd: string) => {
  const [y, m, d] = ymd.split("-");
  return `${d}/${m}/${y}`;
};

const UNITS = ["unidad", "caja", "paquete", "par", "ampolla", "frasco", "blister", "sobre", "rollo", "litro", "ml"];

const REASON_LABEL: Record<string, string> = {
  ingreso: "Ingreso",
  uso: "Uso",
  vencimiento: "Baja por vencimiento",
  perdida: "Pérdida",
  ajuste: "Ajuste",
};

async function call(url: string, method: "POST" | "PATCH", body: object): Promise<{ ok: boolean; error?: string } & Record<string, unknown>> {
  try {
    const r = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return await r.json();
  } catch {
    return { ok: false, error: "No se pudo conectar." };
  }
}

/** Productos e insumos del consultorio: lista con lotes, vencimientos y stock bajo. Cualquier staff la ve; cargar o dar de baja depende de lo que habilite el admin. */
export function StockView({ actor }: { actor: Actor }) {
  const [data, refresh] = usePoll<{ ok: boolean; overview: StockOverview }>("/api/stock", 15000);
  const [filter, setFilter] = useState<Filter>("todos");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const ov = data?.overview;
  const canManage = ov?.canManage ?? false;

  const flagged = useMemo(() => {
    const soon = new Set(ov?.expiringSoon.map((l) => l.itemId));
    const exp = new Set(ov?.expired.map((l) => l.itemId));
    return { soon, exp };
  }, [ov]);

  const items = useMemo(() => {
    if (!ov) return [];
    const term = q.trim().toLowerCase();
    return ov.items.filter((i) => {
      if (term && !`${i.name} ${i.category}`.toLowerCase().includes(term)) return false;
      if (filter === "bajo") return i.low;
      if (filter === "vence") return flagged.soon.has(i.id);
      if (filter === "vencido") return flagged.exp.has(i.id);
      return true;
    });
  }, [ov, q, filter, flagged]);

  async function act(url: string, method: "POST" | "PATCH", body: object, okMsg?: (r: Record<string, unknown>) => string) {
    const r = await call(url, method, body);
    if (!r.ok) {
      setMsg(r.error ?? "No se pudo completar.");
      return false;
    }
    setMsg(okMsg ? okMsg(r) : "Listo.");
    setPanel(null);
    refresh();
    return true;
  }

  const filters: { id: Filter; label: string; n: number }[] = [
    { id: "todos", label: "Todos", n: ov?.items.length ?? 0 },
    { id: "bajo", label: "Stock bajo", n: ov?.low.length ?? 0 },
    { id: "vence", label: "Por vencer", n: flagged.soon.size },
    { id: "vencido", label: "Vencidos", n: flagged.exp.size },
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex shrink-0 flex-wrap items-end gap-x-3.5 gap-y-2 px-4 pb-2 pt-7 sm:px-10">
        <div className="flex flex-col">
          <h2 className="font-display text-[26px] font-medium leading-tight tracking-[-.01em]">Stock</h2>
          <span className="mt-1.5 text-[14px] text-neutral-400">Insumos del consultorio, con lotes y vencimientos.</span>
        </div>
        <span className="flex-1" />
        <div className="flex gap-0.5 rounded-lg border border-neutral-800 p-0.5" role="group" aria-label="Vista">
          {([false, true] as const).map((h) => (
            <button
              key={String(h)}
              type="button"
              aria-pressed={showHistory === h}
              onClick={() => setShowHistory(h)}
              className={`touch-lg h-7 rounded-md px-2.5 text-[12.5px] transition-colors ${
                showHistory === h ? "bg-accent-800 text-fg" : "text-neutral-400 hover:text-fg"
              }`}
            >
              {h ? "Historial" : "Ver productos"}
            </button>
          ))}
        </div>
        {actor.activeOrg?.canAdmin && (
          <button className={BTN} onClick={() => setShowSettings((s) => !s)}>
            Permisos
          </button>
        )}
        {canManage && (
          <button className={BTN_DARK} onClick={() => setPanel({ kind: "nuevo" })}>
            Nuevo producto
          </button>
        )}
      </header>

      <div className="min-w-0 flex-1 overflow-y-auto px-4 py-5 sm:px-10 sm:py-6">
        {!ov ? (
          <p className="text-[13px] text-neutral-500">Cargando…</p>
        ) : (
          <div className="flex flex-col gap-5">
            {msg && (
              <button onClick={() => setMsg(null)} className="self-start rounded-md bg-surface px-3 py-2 text-left text-[13px] shadow-sm">
                {msg}
              </button>
            )}

            {showSettings && actor.activeOrg?.canAdmin && (
              <SettingsCard ov={ov} onSave={(roles, expiryDays) => act("/api/stock/settings", "PATCH", { roles, expiryDays }, () => "Permisos guardados.")} />
            )}

            {panel?.kind === "nuevo" && (
              <ItemForm
                title="Nuevo producto"
                onCancel={() => setPanel(null)}
                withLot
                onSubmit={async (v) => {
                  const r = await call("/api/stock", "POST", v);
                  if (!r.ok) return setMsg(r.error ?? "No se pudo crear el producto.");
                  if (v.quantity) {
                    const l = await call(`/api/stock/${r.itemId}/lots`, "POST", {
                      quantity: v.quantity,
                      expiresOn: v.expiresOn,
                      lotCode: v.lotCode,
                    });
                    setMsg(l.ok ? "Producto creado con su primer lote." : `Producto creado, pero el lote no: ${l.error}`);
                  } else setMsg("Producto creado. Ahora ingresá su primer lote, con el vencimiento.");
                  setPanel(null);
                  refresh();
                }}
              />
            )}

            {ov.expired.length > 0 && (
              <div className="flex items-center gap-3 rounded-lg bg-surface px-4 py-3 shadow-sm">
                <span className="flex-1 text-[13px]">
                  <b className="font-medium">{ov.expired.length === 1 ? "1 lote vencido" : `${ov.expired.length} lotes vencidos`}</b>{" "}
                  <span className="text-neutral-400">
                    ({ov.expired.map((l) => `${l.item} ${fmtDate(l.expiresOn)}`).join(" · ")}). No se descuentan; hay que darlos de baja.
                  </span>
                </span>
                {canManage && (
                  <button className={BTN_DARK} onClick={() => act("/api/stock/write-off-expired", "POST", {}, (r) => `Se dieron de baja ${r.lots} lote(s), ${r.units} unidades.`)}>
                    Dar de baja vencidos
                  </button>
                )}
              </div>
            )}

            {showHistory ? (
              <History />
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  {filters.map((f) => (
                    <button
                      key={f.id}
                      onClick={() => setFilter(f.id)}
                      className={`touch-lg h-8 rounded-pill border px-3 text-[12.5px] transition-colors ${
                        filter === f.id ? "border-accent bg-accent text-bg" : "border-neutral-800 text-neutral-400 hover:border-accent-700"
                      }`}
                    >
                      {f.label} <span className="tabular-nums text-neutral-500">{f.n}</span>
                    </button>
                  ))}
                  <span className="flex-1" />
                  <input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar en el stock" placeholder="Buscar producto o categoría" className={`${FIELD} !w-[300px] max-w-full`} />
                </div>

                {ov.items.length === 0 ? (
                  <p className="text-[13px] leading-normal text-neutral-400">
                    Todavía no hay productos cargados.{" "}
                    {canManage ? "Creá el primero con «Nuevo producto» o pedíselo al Asistente." : "Pedile a alguien habilitado que los cargue."}
                  </p>
                ) : items.length === 0 ? (
                  <p className="text-[13px] text-neutral-400">Nada coincide con ese filtro.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <div className="min-w-[640px]">
                    <div className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_90px_110px_110px] gap-x-4 border-b border-neutral-800 px-3 py-2">
                      {["Producto", "Categoría", "Stock", "Vence", "Estado"].map((h) => (
                        <span key={h} className={SECTION_TITLE}>
                          {h}
                        </span>
                      ))}
                    </div>
                    {items.map((i) => (
                      <ItemRow
                        key={i.id}
                        item={i}
                        soonLots={new Set(ov.expiringSoon.filter((l) => l.itemId === i.id).map((l) => l.lotId))}
                        expanded={open === i.id}
                        onToggle={() => setOpen(open === i.id ? null : i.id)}
                        canManage={canManage}
                        panel={panel && "itemId" in panel && panel.itemId === i.id ? panel : null}
                        setPanel={setPanel}
                        act={act}
                      />
                    ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function ItemRow({
  item: i,
  soonLots,
  expanded,
  onToggle,
  canManage,
  panel,
  setPanel,
  act,
}: {
  item: StockItem;
  /** Lotes de este producto que vencen pronto. */
  soonLots: Set<string>;
  expanded: boolean;
  onToggle: () => void;
  canManage: boolean;
  panel: Panel;
  setPanel: (p: Panel) => void;
  act: (url: string, method: "POST" | "PATCH", body: object, okMsg?: (r: Record<string, unknown>) => string) => Promise<boolean>;
}) {
  const nextLot = i.lots.find((l) => !l.expired && l.expiresOn);
  const status =
    i.expiredQuantity > 0 ? "Vencido" : i.available === 0 ? "Sin stock" : soonLots.size > 0 ? "Por vencer" : i.low ? "Stock bajo" : null;
  return (
    <div className={`cl-row border-b border-neutral-800 transition-colors ${expanded ? "rounded-lg bg-surface" : ""}`}>
      <button
        onClick={onToggle}
        className="grid w-full grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_90px_110px_110px] items-center gap-x-4 px-3 py-3 text-left"
        aria-expanded={expanded}
      >
        <span className="truncate text-[14.5px]">{i.name}</span>
        <span className="truncate text-[13px] text-neutral-400">
          {i.category || "Sin categoría"}
          {i.minQuantity > 0 ? <span className="text-neutral-500"> · mín. {i.minQuantity}</span> : null}
        </span>
        <span className="tabular-nums text-[14px]">
          {i.available} <span className="text-[12px] text-neutral-500">{i.unit}</span>
        </span>
        <span className="tabular-nums text-[13px] text-neutral-400">
          {nextLot?.expiresOn ? fmtDate(nextLot.expiresOn) : i.lots.length ? "sin venc." : "—"}
        </span>
        <span>
          <StatusPill status={status} />
        </span>
      </button>

      {expanded && (
        <div className="flex flex-col gap-3 border-t border-neutral-800 px-4 py-3">
          <div className={SECTION_TITLE}>Lotes · primero en vencer, primero en salir</div>
          {i.lots.length === 0 ? (
            <p className="text-[13px] text-neutral-400">Sin lotes con stock.</p>
          ) : (
            <div className="grid grid-cols-[minmax(0,1fr)_90px_110px_110px_auto] items-center gap-x-4 gap-y-1.5 text-[13.5px]">
              {i.lots.map((l) => (
                <div key={l.id} className="contents">
                  <span className="truncate">
                    {l.lotCode ? `Lote ${l.lotCode}` : "Lote sin código"}
                    {l.id === nextLot?.id && <span className="text-neutral-500"> · se usa primero</span>}
                  </span>
                  <span className="tabular-nums">
                    {l.quantity} <span className="text-[12px] text-neutral-500">{i.unit}</span>
                  </span>
                  <span className="tabular-nums text-neutral-400">{l.expiresOn ? fmtDate(l.expiresOn) : "sin venc."}</span>
                  <span>
                    <StatusPill status={l.expired ? "Vencido" : soonLots.has(l.id) ? "Por vencer" : null} />
                  </span>
                  {canManage ? (
                    <button
                      className={BTN}
                      onClick={() =>
                        confirm(`¿Dar de baja el lote entero (${l.quantity} ${i.unit})?`) &&
                        act(`/api/stock/lots/${l.id}/write-off`, "POST", { reason: l.expired ? "vencimiento" : "ajuste" }, () => "Lote dado de baja.")
                      }
                    >
                      Dar de baja
                    </button>
                  ) : (
                    <span />
                  )}
                </div>
              ))}
            </div>
          )}

          {canManage && !panel && (
            <div className="flex flex-wrap gap-2">
              <button className={BTN_DARK} onClick={() => setPanel({ kind: "lote", itemId: i.id })}>
                Ingresar lote
              </button>
              <button className={BTN} disabled={i.available === 0} onClick={() => setPanel({ kind: "descontar", itemId: i.id })}>
                Descontar
              </button>
              <button className={BTN} onClick={() => setPanel({ kind: "editar", itemId: i.id })}>
                Editar producto
              </button>
            </div>
          )}

          {panel?.kind === "lote" && <LotForm item={i} onCancel={() => setPanel(null)} act={act} />}
          {panel?.kind === "descontar" && <RemoveForm item={i} onCancel={() => setPanel(null)} act={act} />}
          {panel?.kind === "editar" && (
            <ItemForm
              title="Editar producto"
              initial={i}
              onCancel={() => setPanel(null)}
              onSubmit={(v) => act(`/api/stock/${i.id}`, "PATCH", v, () => "Producto actualizado.")}
              onDeactivate={() =>
                confirm(`¿Dar de baja "${i.name}" del catálogo? El historial se conserva.`) &&
                act(`/api/stock/${i.id}`, "PATCH", { active: false }, () => "Producto dado de baja del catálogo.")
              }
            />
          )}
        </div>
      )}
    </div>
  );
}

/** «OK» en gris; cualquier alerta, resaltada. */
function StatusPill({ status }: { status: string | null }) {
  return <Pill className={status ? "!border-accent !text-fg" : ""}>{status ?? "OK"}</Pill>;
}

function ItemForm({
  title,
  initial,
  withLot,
  onSubmit,
  onCancel,
  onDeactivate,
}: {
  title: string;
  initial?: StockItem;
  /** Al crear: permite cargar de una vez la cantidad inicial y su vencimiento. */
  withLot?: boolean;
  onSubmit: (v: {
    name: string;
    unit: string;
    category: string;
    minQuantity: number;
    quantity?: number;
    expiresOn?: string;
    lotCode?: string;
  }) => void;
  onCancel: () => void;
  onDeactivate?: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [unit, setUnit] = useState(initial?.unit ?? "unidad");
  const [category, setCategory] = useState(initial?.category ?? "");
  const [min, setMin] = useState(String(initial?.minQuantity ?? 0));
  const [quantity, setQuantity] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const [lotCode, setLotCode] = useState("");
  return (
    <form
      className="flex max-w-[760px] flex-col gap-5 rounded-xl bg-surface p-6 shadow-sm"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({
          name,
          unit,
          category,
          minQuantity: Number(min) || 0,
          ...(withLot && { quantity: Number(quantity) || undefined, expiresOn, lotCode }),
        });
      }}
    >
      <div className="flex items-center justify-between">
        <h3 className="font-display text-[20px] font-medium leading-tight tracking-[-.01em]">{title}</h3>
        <button className={BTN} type="button" onClick={onCancel}>
          Cerrar
        </button>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5 text-[12px] text-neutral-500">
          Nombre (ej. Guantes de látex)
          <input className={FIELD} value={name} onChange={(e) => setName(e.target.value)} required />
        </label>
        <label className="flex flex-col gap-1.5 text-[12px] text-neutral-500">
          Unidad
          <select className={FIELD} value={unit} onChange={(e) => setUnit(e.target.value)}>
            {(UNITS.includes(unit) ? UNITS : [unit, ...UNITS]).map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5 text-[12px] text-neutral-500">
          Categoría
          <input className={FIELD} value={category} onChange={(e) => setCategory(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1.5 text-[12px] text-neutral-500">
          Stock mínimo
          <input className={FIELD} type="number" min={0} value={min} onChange={(e) => setMin(e.target.value)} />
        </label>
      </div>
      {withLot && (
        <>
          <div className={SECTION_TITLE}>Primer ingreso (opcional)</div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5 text-[12px] text-neutral-500">
              Cantidad inicial
              <input className={FIELD} type="number" min={1} value={quantity} onChange={(e) => setQuantity(e.target.value)} />
            </label>
            <label className="flex flex-col gap-1.5 text-[12px] text-neutral-500">
              Vence (DD/MM/AAAA o MM/AAAA)
              <input className={FIELD} value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} disabled={!quantity} />
            </label>
            <label className="flex flex-col gap-1.5 text-[12px] text-neutral-500">
              Código de lote (opcional)
              <input className={FIELD} value={lotCode} onChange={(e) => setLotCode(e.target.value)} disabled={!quantity} />
            </label>
          </div>
          <p className="text-[12px] text-neutral-500">El vencimiento es de cada lote: cuando llegue mercadería nueva, usá «Ingresar lote» con su fecha.</p>
        </>
      )}
      <div className="flex gap-2">
        <button className={`${BTN_DARK} h-10 px-4 text-[13px]`} type="submit">
          {withLot ? "Crear producto" : "Guardar"}
        </button>
        <button className={`${BTN} h-10 px-4 text-[13px]`} type="button" onClick={onCancel}>
          Cancelar
        </button>
        <span className="flex-1" />
        {onDeactivate && (
          <button className={BTN} type="button" onClick={onDeactivate}>
            Dar de baja producto
          </button>
        )}
      </div>
    </form>
  );
}

type ActFn = (url: string, method: "POST" | "PATCH", body: object, okMsg?: (r: Record<string, unknown>) => string) => Promise<boolean>;

function LotForm({ item, onCancel, act }: { item: StockItem; onCancel: () => void; act: ActFn }) {
  const [quantity, setQuantity] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const [lotCode, setLotCode] = useState("");
  return (
    <form
      className="flex flex-col gap-3 rounded-lg border border-neutral-800 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        act(`/api/stock/${item.id}/lots`, "POST", { quantity: Number(quantity), expiresOn, lotCode }, (r) => `Ingresado. Disponible: ${r.available}.`);
      }}
    >
      <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3">
        <input className={FIELD} type="number" min={1} placeholder={`Cantidad (${item.unit})`} value={quantity} onChange={(e) => setQuantity(e.target.value)} required />
        <input className={FIELD} placeholder="Vence (DD/MM/AAAA o MM/AAAA)" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} />
        <input className={FIELD} placeholder="Código de lote (opcional)" value={lotCode} onChange={(e) => setLotCode(e.target.value)} />
      </div>
      <p className="text-[12px] text-neutral-500">Dejá el vencimiento vacío si el producto no vence.</p>
      <div className="flex gap-2">
        <button className={BTN_DARK} type="submit">
          Ingresar
        </button>
        <button className={BTN} type="button" onClick={onCancel}>
          Cancelar
        </button>
      </div>
    </form>
  );
}

function RemoveForm({ item, onCancel, act }: { item: StockItem; onCancel: () => void; act: ActFn }) {
  const [quantity, setQuantity] = useState("1");
  const [reason, setReason] = useState<"uso" | "perdida" | "ajuste">("uso");
  const [note, setNote] = useState("");
  return (
    <form
      className="flex flex-col gap-3 rounded-lg border border-neutral-800 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        act(`/api/stock/${item.id}/remove`, "POST", { quantity: Number(quantity), reason, note }, (r) =>
          Number(r.shortfall) > 0
            ? `Se descontaron ${r.taken}; faltaban ${r.shortfall} más. Disponible: ${r.available}.`
            : `Descontado. Disponible: ${r.available}.`,
        );
      }}
    >
      <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3">
        <input className={FIELD} type="number" min={1} max={item.available} value={quantity} onChange={(e) => setQuantity(e.target.value)} required />
        <select className={FIELD} value={reason} onChange={(e) => setReason(e.target.value as typeof reason)}>
          <option value="uso">Uso</option>
          <option value="perdida">Pérdida / rotura</option>
          <option value="ajuste">Ajuste de inventario</option>
        </select>
        <input className={FIELD} placeholder="Nota (opcional)" value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      <p className="text-[12px] text-neutral-500">Descuenta primero del lote que vence antes.</p>
      <div className="flex gap-2">
        <button className={BTN_DARK} type="submit">
          Descontar
        </button>
        <button className={BTN} type="button" onClick={onCancel}>
          Cancelar
        </button>
      </div>
    </form>
  );
}

function SettingsCard({ ov, onSave }: { ov: StockOverview; onSave: (roles: string[], expiryDays: number) => void }) {
  const [roles, setRoles] = useState<string[]>(ov.settings.roles);
  const [days, setDays] = useState(String(ov.settings.expiryDays));
  const toggle = (r: string) => setRoles((cur) => (cur.includes(r) ? cur.filter((x) => x !== r) : [...cur, r]));
  return (
    <div className="flex flex-col gap-3 rounded-xl bg-surface p-4 shadow-sm">
      <div className={SECTION_TITLE}>Quién puede cargar y dar de baja stock</div>
      <p className="text-[12px] text-neutral-500">Todo el equipo puede ver el stock. Los administradores siempre pueden modificarlo.</p>
      <div className="flex flex-wrap items-center gap-4 text-[13px]">
        {[
          ["medico", "Médicos/as"],
          ["recepcion", "Recepción"],
        ].map(([id, label]) => (
          <label key={id} className="flex items-center gap-2">
            <input type="checkbox" checked={roles.includes(id)} onChange={() => toggle(id)} /> {label}
          </label>
        ))}
        <label className="flex items-center gap-2 text-neutral-400">
          Avisar vencimientos con
          <input className={`${FIELD} !w-[70px]`} type="number" min={1} max={365} value={days} onChange={(e) => setDays(e.target.value)} />
          días
        </label>
      </div>
      <div>
        <button className={BTN_DARK} onClick={() => onSave(roles, Number(days))}>
          Guardar
        </button>
      </div>
    </div>
  );
}

function History() {
  const [data] = usePoll<{ ok: boolean; movements: StockMovement[] }>("/api/stock/movements?limit=150", 15000);
  if (!data) return <p className="text-[13px] text-neutral-500">Cargando…</p>;
  if (data.movements.length === 0) return <p className="text-[13px] text-neutral-400">Todavía no hay movimientos.</p>;
  return (
    <div className="grid grid-cols-[110px_1fr_auto] gap-x-4 gap-y-2 text-[13px]">
      {data.movements.map((m) => (
        <div key={m.id} className="contents">
          <span className="tabular-nums text-neutral-500">
            {fmtDate(m.createdAt.slice(0, 10))} {m.createdAt.slice(11, 16)}
          </span>
          <span className="truncate">
            {m.itemName} <span className="text-neutral-500">· {REASON_LABEL[m.reason] ?? m.reason} · {m.actorName}{m.source === "agent" ? " (vía Asistente)" : ""}{m.note ? ` · ${m.note}` : ""}</span>
          </span>
          <span className="tabular-nums">{m.delta > 0 ? `+${m.delta}` : m.delta}</span>
        </div>
      ))}
    </div>
  );
}
