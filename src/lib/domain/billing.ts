import {
  createPriceItem as insertPriceItem,
  getPriceItem,
  getPricingRoles,
  listPriceHistory,
  listPriceItems,
  setPricingRoles,
  updatePriceItem as persistPriceItem,
  type BillingSource,
  type BillingWho,
  type PriceItem,
  type PriceKind,
} from "@/lib/db/billing-repo";
import { getStockItem } from "@/lib/db/stock-repo";
import { getProvider, listProviders } from "@/lib/db/repo";
import type { Actor, StaffRole } from "@/lib/domain/types";

/**
 * Lista de precios del consultorio. Única implementación: la usan los endpoints
 * (`src/app/api/prices/**`) y las tools del agente; cada caller pasa el `actor` de la sesión.
 * Los cobros (ingresos) viven en `charges.ts`.
 *
 * Quién puede qué:
 *  · ver precios: todo el staff del consultorio;
 *  · cambiar precios y anular cobros: el admin, más los roles que el admin habilite
 *    (recepción viene habilitada por defecto).
 */

export type Result<T> = ({ ok: true } & T) | { ok: false; error: string; status: number };
const fail = (error: string, status = 400): { ok: false; error: string; status: number } => ({ ok: false, error, status });

export type { PriceItem, PriceKind };

const KINDS: PriceKind[] = ["consulta", "tratamiento", "producto"];
const cleanName = (s: unknown) => (typeof s === "string" ? s.trim().replace(/\s+/g, " ") : "");
const amountOk = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 100_000_000;

interface Ctx {
  orgId: string;
  actor: Actor;
  who: BillingWho;
}

function staffCtx(actor: Actor, source: BillingSource): Ctx | undefined {
  if (actor.role === "paciente" || !actor.activeOrg) return undefined;
  return { orgId: actor.activeOrg.id, actor, who: { id: actor.userId, name: actor.name, source } };
}

/** El admin siempre puede; el resto, solo si su rol está habilitado por el admin. */
export async function canEditPrices(actor: Actor): Promise<boolean> {
  if (actor.role === "paciente" || !actor.activeOrg) return false;
  if (actor.activeOrg.canAdmin) return true;
  return (await getPricingRoles(actor.activeOrg.id)).includes(actor.role as StaffRole);
}

async function editCtx(actor: Actor, source: BillingSource): Promise<Result<{ ctx: Ctx }>> {
  const ctx = staffCtx(actor, source);
  if (!ctx) return fail("Solo el equipo del consultorio puede usar precios.", 403);
  if (!(await canEditPrices(actor)))
    return fail("No tenés permiso para cambiar precios. Pedile a un administrador.", 403);
  return { ok: true, ctx };
}

// ---------------------------------------------------------------------------
// Catálogo de precios
// ---------------------------------------------------------------------------

export async function listPrices(
  actor: Actor,
  opts: { includeInactive?: boolean } = {},
): Promise<Result<{ items: PriceItem[]; canEdit: boolean; roles: StaffRole[]; providers: { id: string; name: string }[] }>> {
  const ctx = staffCtx(actor, "manual");
  if (!ctx) return fail("Solo el equipo del consultorio puede ver los precios.", 403);
  const [items, canEdit, roles, provs] = await Promise.all([
    listPriceItems(ctx.orgId, opts.includeInactive),
    canEditPrices(actor),
    getPricingRoles(ctx.orgId),
    listProviders(ctx.orgId),
  ]);
  // El médico ve el general y lo suyo, no los precios propios de colegas.
  const mine = actor.role === "medico" ? actor.activeOrg?.providerId : undefined;
  return {
    ok: true,
    items: mine ? items.filter((i) => !i.providerId || i.providerId === mine) : items,
    canEdit,
    roles,
    providers: provs.filter((p) => p.active && (!mine || p.id === mine)).map((p) => ({ id: p.id, name: p.name })),
  };
}

export async function createPrice(
  actor: Actor,
  v: { kind: PriceKind; name: string; amount: number; providerId?: string | null; stockItemId?: string | null },
  source: BillingSource = "manual",
): Promise<Result<{ itemId: string }>> {
  const g = await editCtx(actor, source);
  if (!g.ok) return g;
  if (!KINDS.includes(v.kind)) return fail("El tipo tiene que ser consulta, tratamiento o producto.");
  const name = cleanName(v.name);
  if (!name) return fail("Falta el nombre.");
  if (!amountOk(v.amount)) return fail("El importe tiene que ser un número entero de pesos, 0 o más.");

  if (actor.role === "medico" && v.providerId && v.providerId !== actor.activeOrg?.providerId)
    return fail("Solo podés cargar precios tuyos o generales.", 403);
  let providerId: string | null = null;
  if (v.providerId) {
    const p = await getProvider(v.providerId);
    if (!p || p.organizationId !== g.ctx.orgId) return fail("Profesional no encontrado en este consultorio.", 404);
    providerId = p.id;
  }
  let stockItemId: string | null = null;
  if (v.stockItemId) {
    if (v.kind !== "producto") return fail("Solo un producto puede vincularse al stock.");
    const s = await getStockItem(g.ctx.orgId, v.stockItemId);
    if (!s) return fail("Producto de stock no encontrado.", 404);
    stockItemId = s.id;
  }
  try {
    const itemId = await insertPriceItem(g.ctx.orgId, { kind: v.kind, name, amount: v.amount, providerId, stockItemId }, g.ctx.who);
    return { ok: true, itemId };
  } catch (err) {
    if ((err as { code?: string }).code === "23505")
      return fail(`Ya existe "${name}"${providerId ? " para ese profesional" : ""}. Editá el existente.`, 409);
    throw err;
  }
}

export async function updatePrice(
  actor: Actor,
  id: string,
  v: {
    name?: string;
    amount?: number;
    active?: boolean;
    stockItemId?: string | null;
    durationMinutes?: number | null;
    patientBookable?: boolean;
  },
  source: BillingSource = "manual",
): Promise<Result<{ item: string; oldAmount: number; amount: number }>> {
  const g = await editCtx(actor, source);
  if (!g.ok) return g;
  const cur = await getPriceItem(g.ctx.orgId, id);
  if (!cur) return fail("Precio no encontrado.", 404);
  if (actor.role === "medico" && cur.providerId && cur.providerId !== actor.activeOrg?.providerId)
    return fail("Ese precio es de otro profesional.", 403);
  const name = v.name === undefined ? cur.name : cleanName(v.name);
  if (!name) return fail("Falta el nombre.");
  const amount = v.amount ?? cur.amount;
  if (!amountOk(amount)) return fail("El importe tiene que ser un número entero de pesos, 0 o más.");
  if (v.durationMinutes !== undefined && v.durationMinutes !== null) {
    if (!Number.isInteger(v.durationMinutes) || v.durationMinutes < 5 || v.durationMinutes > 480) {
      return fail("La duración tiene que ser un número entero de minutos entre 5 y 480.");
    }
    if (cur.kind === "producto") return fail("Un producto no tiene duración.");
  }
  let stockItemId = cur.stockItemId;
  if (v.stockItemId !== undefined) {
    if (v.stockItemId && cur.kind !== "producto") return fail("Solo un producto puede vincularse al stock.");
    if (v.stockItemId && !(await getStockItem(g.ctx.orgId, v.stockItemId))) return fail("Producto de stock no encontrado.", 404);
    stockItemId = v.stockItemId;
  }
  try {
    await persistPriceItem(
      g.ctx.orgId,
      cur,
      {
        name,
        amount,
        active: v.active ?? cur.active,
        stockItemId,
        durationMinutes: v.durationMinutes,
        patientBookable: v.patientBookable,
      },
      g.ctx.who,
    );
  } catch (err) {
    if ((err as { code?: string }).code === "23505") return fail(`Ya existe otro precio llamado "${name}".`, 409);
    throw err;
  }
  return { ok: true, item: name, oldAmount: cur.amount, amount };
}

export async function priceHistory(actor: Actor, itemId: string) {
  const ctx = staffCtx(actor, "manual");
  if (!ctx) return fail("Solo el equipo del consultorio puede ver los precios.", 403);
  if (!(await getPriceItem(ctx.orgId, itemId))) return fail("Precio no encontrado.", 404);
  return { ok: true as const, history: await listPriceHistory(ctx.orgId, itemId) };
}

/** Admin: qué roles, además del admin, pueden cambiar precios y anular ventas. */
export async function updatePricingRoles(actor: Actor, roles: StaffRole[]): Promise<Result<{ roles: StaffRole[] }>> {
  if (actor.role === "paciente" || !actor.activeOrg) return fail("No autorizado.", 403);
  if (!actor.activeOrg.canAdmin) return fail("Solo un administrador puede configurar esto.", 403);
  if (!Array.isArray(roles) || !roles.every((r) => r === "medico" || r === "recepcion")) return fail("Roles inválidos.");
  const next = [...new Set(roles)];
  await setPricingRoles(actor.activeOrg.id, next);
  return { ok: true, roles: next };
}

/** Busca ítems del catálogo por nombre (sin tildes ni mayúsculas), para que el agente no adivine. */
export async function findPrices(actor: Actor, query: string): Promise<Result<{ matches: PriceItem[] }>> {
  const r = await listPrices(actor);
  if (!r.ok) return r;
  const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  const q = norm(query.trim());
  const exact = r.items.filter((i) => norm(i.name) === q);
  return { ok: true, matches: exact.length ? exact : r.items.filter((i) => norm(i.name).includes(q)) };
}
