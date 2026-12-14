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

export type CatalogKind = "consulta" | "tratamiento" | "producto";
export type BillingSource = "manual" | "agent";

export interface CatalogItem {
  id: string;
  organizationId: string;
  kind: CatalogKind;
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

export interface BillingWho {
  id: string;
  name: string;
  source: BillingSource;
}

const toItem = (r: Row): CatalogItem => ({
  id: r.id as string,
  organizationId: r.organization_id as string,
  kind: r.kind as CatalogKind,
  name: r.name as string,
  amount: Number(r.amount),
  providerId: (r.provider_id as string) ?? null,
  providerName: (r.provider_name as string) ?? null,
  stockItemId: (r.stock_item_id as string) ?? null,
  active: Boolean(r.active),
  durationMinutes: r.duration_minutes == null ? null : Number(r.duration_minutes),
  patientBookable: r.patient_bookable == null ? true : Boolean(r.patient_bookable),
});

export async function getCatalogRoles(orgId: string): Promise<StaffRole[]> {
  const [r] = (await getSql()`SELECT catalog_roles FROM organizations WHERE id = ${orgId}`) as unknown as Row[];
  return JSON.parse((r?.catalog_roles as string) || "[]") as StaffRole[];
}

export async function setCatalogRoles(orgId: string, roles: StaffRole[]): Promise<void> {
  await getSql()`UPDATE organizations SET catalog_roles = ${JSON.stringify(roles)} WHERE id = ${orgId}`;
}

export async function listCatalogItems(orgId: string, includeInactive = false): Promise<CatalogItem[]> {
  const rows = (await getSql()`
    SELECT i.*, p.name AS provider_name
    FROM catalog_items i LEFT JOIN providers p ON p.id = i.provider_id
    WHERE i.organization_id = ${orgId} AND (i.active OR ${includeInactive})
    ORDER BY i.kind, lower(i.name), p.name NULLS FIRST`) as unknown as Row[];
  return rows.map(toItem);
}

export async function getCatalogItem(orgId: string, id: string): Promise<CatalogItem | undefined> {
  const [r] = (await getSql()`
    SELECT i.*, p.name AS provider_name
    FROM catalog_items i LEFT JOIN providers p ON p.id = i.provider_id
    WHERE i.id = ${id} AND i.organization_id = ${orgId}`) as unknown as Row[];
  return r ? toItem(r) : undefined;
}

export async function createCatalogItem(
  orgId: string,
  v: { kind: CatalogKind; name: string; amount: number; providerId: string | null; stockItemId: string | null },
  who: BillingWho,
): Promise<string> {
  const id = uid("pli");
  const now = realNowIso();
  await getSql().begin(async (tx) => {
    await tx`
      INSERT INTO catalog_items (id, organization_id, kind, name, amount, provider_id, stock_item_id, created_at)
      VALUES (${id}, ${orgId}, ${v.kind}, ${v.name}, ${v.amount}, ${v.providerId}, ${v.stockItemId}, ${now})`;
    await tx`
      INSERT INTO price_history (id, organization_id, item_id, old_amount, new_amount, changed_by, changed_by_name, source, changed_at)
      VALUES (${uid("prh")}, ${orgId}, ${id}, NULL, ${v.amount}, ${who.id}, ${who.name}, ${who.source}, ${now})`;
  });
  return id;
}

/** Actualiza un ítem; si cambia el importe deja la entrada en el historial. */
export async function updateCatalogItem(
  orgId: string,
  cur: CatalogItem,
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
      UPDATE catalog_items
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
export async function catalogItemForReason(providerId: string, reason: string): Promise<CatalogItem | null> {
  const sql = getSql();
  const r = reason.trim().toLowerCase();
  const rows = (await sql`
    SELECT i.*
    FROM catalog_items i JOIN providers p ON p.organization_id = i.organization_id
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
export async function listBookableItems(orgId: string, opts: { patientOnly?: boolean } = {}): Promise<CatalogItem[]> {
  const rows = (await getSql()`
    SELECT i.* FROM catalog_items i
    WHERE i.organization_id = ${orgId} AND i.active AND i.kind IN ('consulta', 'tratamiento')
      AND (i.patient_bookable OR NOT ${opts.patientOnly ?? false})
    ORDER BY i.kind, lower(i.name)`) as unknown as Row[];
  return rows.map(toItem);
}

/**
 * Mantiene el catálogo al día cuando se usan las herramientas históricas (`setProviderFee`,
 * `addProviderCatalogItem`): crea o actualiza el ítem del profesional con ese nombre.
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
    SELECT i.*, NULL::text AS provider_name FROM catalog_items i
    WHERE i.organization_id = ${orgId} AND i.provider_id = ${providerId} AND lower(i.name) = lower(${name})`) as unknown as Row[];
  if (cur) {
    const item = toItem(cur);
    await updateCatalogItem(orgId, item, { name: item.name, amount, active: true, stockItemId: item.stockItemId }, who);
  } else {
    await createCatalogItem(orgId, { kind, name, amount, providerId, stockItemId: null }, who);
  }
}
