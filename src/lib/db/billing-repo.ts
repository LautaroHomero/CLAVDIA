import { randomUUID } from "node:crypto";
import { realNowIso } from "@/lib/domain/clock";
import type { StaffRole } from "@/lib/domain/types";
import { getSql } from "./connection";

/**
 * Acceso a datos de precios y ventas. Autorización y validación: `src/lib/domain/billing.ts`.
 * Toda query filtra por `organization_id`. Importes en pesos enteros.
 */

type Row = Record<string, unknown>;
const uid = (p: string) => `${p}_${randomUUID().slice(0, 8)}`;

export type PriceKind = "consulta" | "tratamiento" | "producto";
export type BillingSource = "manual" | "agent";

export interface PriceItem {
  id: string;
  organizationId: string;
  kind: PriceKind;
  name: string;
  amount: number;
  providerId: string | null;
  providerName: string | null;
  stockItemId: string | null;
  active: boolean;
  /** Duración de la práctica; null = un slot. */
  durationMinutes: number | null;
  /** Si el paciente puede elegirla solo (además de la política de la clínica). */
  patientBookable: boolean;
}

export interface PriceChange {
  id: string;
  itemId: string;
  oldAmount: number | null;
  newAmount: number;
  changedByName: string;
  source: BillingSource;
  changedAt: string;
}

export interface Sale {
  id: string;
  itemId: string | null;
  itemName: string;
  kind: PriceKind;
  quantity: number;
  unitPrice: number;
  total: number;
  providerId: string | null;
  providerName: string | null;
  patientId: string | null;
  patientName: string | null;
  note: string;
  status: "paid" | "voided";
  createdByName: string;
  source: BillingSource;
  createdAt: string;
  voidReason: string | null;
}

export interface BillingWho {
  id: string;
  name: string;
  source: BillingSource;
}

const toItem = (r: Row): PriceItem => ({
  id: r.id as string,
  organizationId: r.organization_id as string,
  kind: r.kind as PriceKind,
  name: r.name as string,
  amount: Number(r.amount),
  providerId: (r.provider_id as string) ?? null,
  providerName: (r.provider_name as string) ?? null,
  stockItemId: (r.stock_item_id as string) ?? null,
  active: Boolean(r.active),
  durationMinutes: r.duration_minutes == null ? null : Number(r.duration_minutes),
  patientBookable: r.patient_bookable == null ? true : Boolean(r.patient_bookable),
});

export async function getPricingRoles(orgId: string): Promise<StaffRole[]> {
  const [r] = (await getSql()`SELECT pricing_roles FROM organizations WHERE id = ${orgId}`) as unknown as Row[];
  return JSON.parse((r?.pricing_roles as string) || "[]") as StaffRole[];
}

export async function setPricingRoles(orgId: string, roles: StaffRole[]): Promise<void> {
  await getSql()`UPDATE organizations SET pricing_roles = ${JSON.stringify(roles)} WHERE id = ${orgId}`;
}

export async function listPriceItems(orgId: string, includeInactive = false): Promise<PriceItem[]> {
  const rows = (await getSql()`
    SELECT i.*, p.name AS provider_name
    FROM price_list_items i LEFT JOIN providers p ON p.id = i.provider_id
    WHERE i.organization_id = ${orgId} AND (i.active OR ${includeInactive})
    ORDER BY i.kind, lower(i.name), p.name NULLS FIRST`) as unknown as Row[];
  return rows.map(toItem);
}

export async function getPriceItem(orgId: string, id: string): Promise<PriceItem | undefined> {
  const [r] = (await getSql()`
    SELECT i.*, p.name AS provider_name
    FROM price_list_items i LEFT JOIN providers p ON p.id = i.provider_id
    WHERE i.id = ${id} AND i.organization_id = ${orgId}`) as unknown as Row[];
  return r ? toItem(r) : undefined;
}

export async function createPriceItem(
  orgId: string,
  v: { kind: PriceKind; name: string; amount: number; providerId: string | null; stockItemId: string | null },
  who: BillingWho,
): Promise<string> {
  const id = uid("pli");
  const now = realNowIso();
  await getSql().begin(async (tx) => {
    await tx`
      INSERT INTO price_list_items (id, organization_id, kind, name, amount, provider_id, stock_item_id, created_at)
      VALUES (${id}, ${orgId}, ${v.kind}, ${v.name}, ${v.amount}, ${v.providerId}, ${v.stockItemId}, ${now})`;
    await tx`
      INSERT INTO price_history (id, organization_id, item_id, old_amount, new_amount, changed_by, changed_by_name, source, changed_at)
      VALUES (${uid("prh")}, ${orgId}, ${id}, NULL, ${v.amount}, ${who.id}, ${who.name}, ${who.source}, ${now})`;
  });
  return id;
}

/** Actualiza un ítem; si cambia el importe deja la entrada en el historial. */
export async function updatePriceItem(
  orgId: string,
  cur: PriceItem,
  v: {
    name: string;
    amount: number;
    active: boolean;
    stockItemId: string | null;
    durationMinutes?: number | null;
    patientBookable?: boolean;
  },
  who: BillingWho,
): Promise<void> {
  const now = realNowIso();
  await getSql().begin(async (tx) => {
    await tx`
      UPDATE price_list_items
      SET name = ${v.name}, amount = ${v.amount}, active = ${v.active}, stock_item_id = ${v.stockItemId},
          duration_minutes = ${v.durationMinutes === undefined ? cur.durationMinutes : v.durationMinutes},
          patient_bookable = ${v.patientBookable ?? cur.patientBookable}
      WHERE id = ${cur.id} AND organization_id = ${orgId}`;
    if (v.amount !== cur.amount) {
      await tx`
        INSERT INTO price_history (id, organization_id, item_id, old_amount, new_amount, changed_by, changed_by_name, source, changed_at)
        VALUES (${uid("prh")}, ${orgId}, ${cur.id}, ${cur.amount}, ${v.amount}, ${who.id}, ${who.name}, ${who.source}, ${now})`;
    }
  });
}

export async function listPriceHistory(orgId: string, itemId: string): Promise<PriceChange[]> {
  const rows = (await getSql()`
    SELECT * FROM price_history WHERE organization_id = ${orgId} AND item_id = ${itemId}
    ORDER BY changed_at DESC, id DESC`) as unknown as Row[];
  return rows.map((r) => ({
    id: r.id as string,
    itemId: r.item_id as string,
    oldAmount: r.old_amount === null ? null : Number(r.old_amount),
    newAmount: Number(r.new_amount),
    changedByName: r.changed_by_name as string,
    source: r.source as BillingSource,
    changedAt: r.changed_at as string,
  }));
}

/**
 * Precio de la atención de `providerId` para ese motivo, desde el catálogo (null si no hay nada que aplique):
 * 1) un tratamiento/consulta cuyo nombre coincida con el motivo (el del profesional gana al general; entre
 * varios, el de nombre más largo), 2) si no, la consulta del profesional o la general.
 */
export async function catalogItemForReason(providerId: string, reason: string): Promise<PriceItem | null> {
  const sql = getSql();
  const r = reason.trim().toLowerCase();
  const rows = (await sql`
    SELECT i.*
    FROM price_list_items i JOIN providers p ON p.organization_id = i.organization_id
    WHERE p.id = ${providerId} AND i.active AND i.kind IN ('consulta', 'tratamiento')
      AND (i.provider_id = ${providerId} OR i.provider_id IS NULL)`) as unknown as Row[];
  if (rows.length === 0) return null;
  const rank = (x: Row) => (x.provider_id ? 1_000 : 0) + String(x.name).length;
  const matches = rows
    .filter((x) => r && (r.includes(String(x.name).toLowerCase()) || String(x.name).toLowerCase().includes(r)))
    .sort((a, b) => rank(b) - rank(a));
  if (matches[0]) return toItem(matches[0]);
  const fee = rows
    .filter((x) => x.kind === "consulta")
    .sort((a, b) => (b.provider_id ? 1 : 0) - (a.provider_id ? 1 : 0));
  return fee[0] ? toItem(fee[0]) : null;
}

export async function catalogPriceForReason(providerId: string, reason: string): Promise<number | null> {
  return (await catalogItemForReason(providerId, reason))?.amount ?? null;
}

/**
 * Todas las prácticas reservables del consultorio (`consulta`/`tratamiento` activas) en una sola
 * consulta. Cada una vale para su profesional (`providerId`) o para todos (`null`); opcionalmente
 * solo las que el paciente puede elegir solo.
 */
export async function listBookableItems(orgId: string, opts: { patientOnly?: boolean } = {}): Promise<PriceItem[]> {
  const rows = (await getSql()`
    SELECT i.* FROM price_list_items i
    WHERE i.organization_id = ${orgId} AND i.active AND i.kind IN ('consulta', 'tratamiento')
      AND (i.patient_bookable OR NOT ${opts.patientOnly ?? false})
    ORDER BY i.kind, lower(i.name)`) as unknown as Row[];
  return rows.map(toItem);
}

/**
 * Mantiene el catálogo al día cuando se usan las herramientas históricas (`setProviderFee`,
 * `addProviderPrice`): crea o actualiza el ítem del profesional con ese nombre.
 */
export async function upsertProviderCatalogPrice(
  orgId: string,
  providerId: string,
  kind: "consulta" | "tratamiento",
  name: string,
  amount: number,
  who: BillingWho = { id: "system", name: "Sistema", source: "manual" },
): Promise<void> {
  const [cur] = (await getSql()`
    SELECT i.*, NULL::text AS provider_name FROM price_list_items i
    WHERE i.organization_id = ${orgId} AND i.provider_id = ${providerId} AND lower(i.name) = lower(${name})`) as unknown as Row[];
  if (cur) {
    const item = toItem(cur);
    await updatePriceItem(orgId, item, { name: item.name, amount, active: true, stockItemId: item.stockItemId }, who);
  } else {
    await createPriceItem(orgId, { kind, name, amount, providerId, stockItemId: null }, who);
  }
}

// ---------------------------------------------------------------------------
// Ventas
// ---------------------------------------------------------------------------

const toSale = (r: Row): Sale => ({
  id: r.id as string,
  itemId: (r.item_id as string) ?? null,
  itemName: r.item_name as string,
  kind: r.kind as PriceKind,
  quantity: Number(r.quantity),
  unitPrice: Number(r.unit_price),
  total: Number(r.total),
  providerId: (r.provider_id as string) ?? null,
  providerName: (r.provider_name as string) ?? null,
  patientId: (r.patient_id as string) ?? null,
  patientName: (r.patient_name as string) ?? null,
  note: (r.note as string) ?? "",
  status: r.status as Sale["status"],
  createdByName: r.created_by_name as string,
  source: r.source as BillingSource,
  createdAt: r.created_at as string,
  voidReason: (r.void_reason as string) ?? null,
});

export async function insertSale(
  orgId: string,
  v: {
    item: PriceItem;
    quantity: number;
    providerId: string | null;
    patientId: string | null;
    note: string;
  },
  who: BillingWho,
): Promise<{ id: string; total: number }> {
  const id = uid("sal");
  const total = v.item.amount * v.quantity;
  await getSql()`
    INSERT INTO sales (id, organization_id, item_id, item_name, kind, quantity, unit_price, total, provider_id, patient_id, note, created_by, created_by_name, source, created_at)
    VALUES (${id}, ${orgId}, ${v.item.id}, ${v.item.name}, ${v.item.kind}, ${v.quantity}, ${v.item.amount}, ${total},
            ${v.providerId}, ${v.patientId}, ${v.note}, ${who.id}, ${who.name}, ${who.source}, ${realNowIso()})`;
  return { id, total };
}

export async function getSale(orgId: string, id: string): Promise<Sale | undefined> {
  const [r] = (await getSql()`
    SELECT s.*, pr.name AS provider_name, pa.full_name AS patient_name
    FROM sales s LEFT JOIN providers pr ON pr.id = s.provider_id LEFT JOIN patients pa ON pa.id = s.patient_id
    WHERE s.id = ${id} AND s.organization_id = ${orgId}`) as unknown as Row[];
  return r ? toSale(r) : undefined;
}

export async function listSales(orgId: string, from: string, to: string, limit = 200): Promise<Sale[]> {
  const rows = (await getSql()`
    SELECT s.*, pr.name AS provider_name, pa.full_name AS patient_name
    FROM sales s LEFT JOIN providers pr ON pr.id = s.provider_id LEFT JOIN patients pa ON pa.id = s.patient_id
    WHERE s.organization_id = ${orgId} AND substr(s.created_at, 1, 10) BETWEEN ${from} AND ${to}
    ORDER BY s.created_at DESC, s.id DESC LIMIT ${limit}`) as unknown as Row[];
  return rows.map(toSale);
}

export async function markSaleVoided(orgId: string, id: string, reason: string, who: BillingWho): Promise<boolean> {
  const rows = (await getSql()`
    UPDATE sales SET status = 'voided', voided_at = ${realNowIso()}, voided_by = ${who.id}, void_reason = ${reason}
    WHERE id = ${id} AND organization_id = ${orgId} AND status = 'paid' RETURNING id`) as unknown as Row[];
  return rows.length > 0;
}

// ---------------------------------------------------------------------------
// Resúmenes
// ---------------------------------------------------------------------------

export interface FinanceRow {
  /** `YYYY-MM-DD` (por día) o `YYYY-MM` (por mes). */
  period: string;
  atenciones: { count: number; total: number };
  tratamientos: { count: number; total: number };
  productos: { count: number; total: number };
  total: number;
}

export interface FinanceSummary {
  from: string;
  to: string;
  by: "day" | "month";
  rows: FinanceRow[];
  totals: { atenciones: number; tratamientos: number; productos: number; total: number; sales: number; attended: number };
  byProvider: { providerId: string | null; providerName: string; total: number }[];
  topItems: { name: string; kind: string; quantity: number; total: number }[];
}

/**
 * Ingresos del consultorio entre `from` y `to` (inclusive): atenciones cerradas (`appointments.price`)
 * más ventas pagas (anuladas no cuentan). Un tratamiento/consulta vendido suelto cuenta como tratamiento.
 */
export async function financeSummary(orgId: string, from: string, to: string, by: "day" | "month"): Promise<FinanceSummary> {
  const sql = getSql();
  const att = (await sql`
    SELECT substr(a.start, 1, 10) AS d, a.provider_id, p.name AS provider_name, count(*) AS n, COALESCE(sum(a.price), 0) AS total
    FROM appointments a JOIN providers p ON p.id = a.provider_id
    WHERE a.organization_id = ${orgId} AND a.status = 'completed' AND substr(a.start, 1, 10) BETWEEN ${from} AND ${to}
    GROUP BY 1, 2, 3`) as unknown as Row[];
  const sal = (await sql`
    SELECT substr(s.created_at, 1, 10) AS d, s.kind, s.item_name, s.provider_id, p.name AS provider_name,
           count(*) AS n, sum(s.quantity) AS qty, sum(s.total) AS total
    FROM sales s LEFT JOIN providers p ON p.id = s.provider_id
    WHERE s.organization_id = ${orgId} AND s.status = 'paid' AND substr(s.created_at, 1, 10) BETWEEN ${from} AND ${to}
    GROUP BY 1, 2, 3, 4, 5`) as unknown as Row[];

  const key = (d: string) => (by === "month" ? d.slice(0, 7) : d);
  const periods = new Map<string, FinanceRow>();
  const row = (p: string): FinanceRow => {
    let x = periods.get(p);
    if (!x) {
      x = {
        period: p,
        atenciones: { count: 0, total: 0 },
        tratamientos: { count: 0, total: 0 },
        productos: { count: 0, total: 0 },
        total: 0,
      };
      periods.set(p, x);
    }
    return x;
  };
  const providers = new Map<string, { providerId: string | null; providerName: string; total: number }>();
  const addProvider = (id: string | null, name: string | null, total: number) => {
    const k = id ?? "";
    const cur = providers.get(k) ?? { providerId: id, providerName: name ?? "Sin profesional", total: 0 };
    cur.total += total;
    providers.set(k, cur);
  };
  const items = new Map<string, { name: string; kind: string; quantity: number; total: number }>();

  for (const r of att) {
    const x = row(key(r.d as string));
    x.atenciones.count += Number(r.n);
    x.atenciones.total += Number(r.total);
    x.total += Number(r.total);
    addProvider(r.provider_id as string, r.provider_name as string, Number(r.total));
  }
  for (const r of sal) {
    const x = row(key(r.d as string));
    const bucket = r.kind === "producto" ? x.productos : x.tratamientos;
    bucket.count += Number(r.qty);
    bucket.total += Number(r.total);
    x.total += Number(r.total);
    addProvider((r.provider_id as string) ?? null, (r.provider_name as string) ?? null, Number(r.total));
    const ik = `${r.kind}|${r.item_name}`;
    const it = items.get(ik) ?? { name: r.item_name as string, kind: r.kind as string, quantity: 0, total: 0 };
    it.quantity += Number(r.qty);
    it.total += Number(r.total);
    items.set(ik, it);
  }

  const rows = [...periods.values()].sort((a, b) => a.period.localeCompare(b.period));
  const sum = (f: (r: FinanceRow) => number) => rows.reduce((n, r) => n + f(r), 0);
  return {
    from,
    to,
    by,
    rows,
    totals: {
      atenciones: sum((r) => r.atenciones.total),
      tratamientos: sum((r) => r.tratamientos.total),
      productos: sum((r) => r.productos.total),
      total: sum((r) => r.total),
      sales: sum((r) => r.tratamientos.count + r.productos.count),
      attended: sum((r) => r.atenciones.count),
    },
    byProvider: [...providers.values()].sort((a, b) => b.total - a.total),
    topItems: [...items.values()].sort((a, b) => b.total - a.total).slice(0, 10),
  };
}
