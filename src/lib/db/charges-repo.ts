import { randomUUID } from "node:crypto";
import { realNowIso } from "@/lib/domain/clock";
import { getSql } from "./connection";

/**
 * Acceso a datos de cobros (ingresos). Autorización y validación: `src/lib/domain/charges.ts`.
 * Toda query filtra por `organization_id`. Importes en pesos enteros.
 */

type Row = Record<string, unknown>;
const uid = (p: string) => `${p}_${randomUUID().slice(0, 8)}`;

export type ChargeKind = "cobro" | "seña";
export type ChargeMethod = "efectivo" | "transferencia" | "tarjeta" | "mercadopago" | "otro";
export type LineKind = "consulta" | "tratamiento" | "producto" | "otro";
export type ChargeSource = "manual" | "agent";

export const CHARGE_METHODS: ChargeMethod[] = ["efectivo", "transferencia", "tarjeta", "mercadopago", "otro"];

export interface ChargeLine {
  itemId: string | null;
  name: string;
  kind: LineKind;
  quantity: number;
  /** Precio de lista unitario al momento del cobro (null si el renglón no es del catálogo). */
  listPrice: number | null;
  /** Importe final del renglón, ya multiplicado por la cantidad. */
  amount: number;
}

export interface Charge {
  id: string;
  kind: ChargeKind;
  appointmentId: string | null;
  appointmentStart: string | null;
  patientId: string | null;
  patientName: string | null;
  providerId: string | null;
  providerName: string | null;
  total: number;
  method: ChargeMethod;
  note: string;
  status: "paid" | "voided";
  createdBy: string;
  createdByName: string;
  createdAt: string;
  voidReason: string | null;
  lines: ChargeLine[];
}

export interface ChargeWho {
  id: string;
  name: string;
  source: ChargeSource;
}

const toCharge = (r: Row): Charge => ({
  id: r.id as string,
  kind: r.kind as ChargeKind,
  appointmentId: (r.appointment_id as string) ?? null,
  appointmentStart: (r.appointment_start as string) ?? null,
  patientId: (r.patient_id as string) ?? null,
  patientName: (r.patient_name as string) ?? null,
  providerId: (r.provider_id as string) ?? null,
  providerName: (r.provider_name as string) ?? null,
  total: Number(r.total),
  method: r.method as ChargeMethod,
  note: (r.note as string) ?? "",
  status: r.status as Charge["status"],
  createdBy: r.created_by as string,
  createdByName: r.created_by_name as string,
  createdAt: r.created_at as string,
  voidReason: (r.void_reason as string) ?? null,
  lines: ((r.lines as Row[] | null) ?? []).map((l) => ({
    itemId: (l.item_id as string) ?? null,
    name: l.name as string,
    kind: l.kind as LineKind,
    quantity: Number(l.quantity),
    listPrice: l.list_price == null ? null : Number(l.list_price),
    amount: Number(l.amount),
  })),
});

const SELECT_CHARGES = (sql: ReturnType<typeof getSql>) => sql`
  SELECT c.*, a.start AS appointment_start, pa.full_name AS patient_name, pr.name AS provider_name,
    (SELECT json_agg(ci ORDER BY ci.id) FROM charge_items ci WHERE ci.charge_id = c.id) AS lines
  FROM charges c
  LEFT JOIN appointments a ON a.id = c.appointment_id
  LEFT JOIN patients pa ON pa.id = c.patient_id
  LEFT JOIN providers pr ON pr.id = c.provider_id`;

export async function insertCharge(
  orgId: string,
  v: {
    kind: ChargeKind;
    appointmentId: string | null;
    patientId: string | null;
    providerId: string | null;
    method: ChargeMethod;
    note: string;
    lines: ChargeLine[];
  },
  who: ChargeWho,
): Promise<{ id: string; total: number }> {
  const id = uid("chg");
  const total = v.lines.reduce((n, l) => n + l.amount, 0);
  await getSql().begin(async (tx) => {
    await tx`
      INSERT INTO charges (id, organization_id, kind, appointment_id, patient_id, provider_id, total, method, note,
                           created_by, created_by_name, source, created_at)
      VALUES (${id}, ${orgId}, ${v.kind}, ${v.appointmentId}, ${v.patientId}, ${v.providerId}, ${total}, ${v.method}, ${v.note},
              ${who.id}, ${who.name}, ${who.source}, ${realNowIso()})`;
    const rows = v.lines.map((l) => ({
      id: uid("chi"),
      charge_id: id,
      item_id: l.itemId,
      name: l.name,
      kind: l.kind,
      quantity: l.quantity,
      list_price: l.listPrice,
      amount: l.amount,
    }));
    await tx`INSERT INTO charge_items ${tx(rows)}`;
  });
  return { id, total };
}

export async function getCharge(orgId: string, id: string): Promise<Charge | undefined> {
  const sql = getSql();
  const [r] = (await sql`${SELECT_CHARGES(sql)} WHERE c.id = ${id} AND c.organization_id = ${orgId}`) as unknown as Row[];
  return r ? toCharge(r) : undefined;
}

/** Cobros cargados entre `from` y `to` (fechas inclusive), los más nuevos primero. */
export async function listCharges(orgId: string, from: string, to: string, limit = 300): Promise<Charge[]> {
  const sql = getSql();
  const rows = (await sql`${SELECT_CHARGES(sql)}
    WHERE c.organization_id = ${orgId} AND substr(c.created_at, 1, 10) BETWEEN ${from} AND ${to}
    ORDER BY c.created_at DESC, c.id DESC LIMIT ${limit}`) as unknown as Row[];
  return rows.map(toCharge);
}

export async function chargesForAppointment(orgId: string, appointmentId: string): Promise<Charge[]> {
  const sql = getSql();
  const rows = (await sql`${SELECT_CHARGES(sql)}
    WHERE c.organization_id = ${orgId} AND c.appointment_id = ${appointmentId}
    ORDER BY c.created_at`) as unknown as Row[];
  return rows.map(toCharge);
}

export async function markChargeVoided(orgId: string, id: string, reason: string, who: ChargeWho): Promise<boolean> {
  const rows = (await getSql()`
    UPDATE charges SET status = 'voided', voided_at = ${realNowIso()}, voided_by = ${who.id}, void_reason = ${reason}
    WHERE id = ${id} AND organization_id = ${orgId} AND status = 'paid' RETURNING id`) as unknown as Row[];
  return rows.length > 0;
}

export interface PendingCollection {
  appointmentId: string;
  start: string;
  patientId: string;
  patientName: string;
  providerId: string;
  providerName: string;
  reason: string;
  expected: number;
  /** Señas ya cobradas de ese turno. */
  deposits: number;
}

/** Turnos atendidos entre `from` y `to` que todavía no tienen un cobro (una seña sola no lo salda). */
export async function listPendingCollections(orgId: string, from: string, to: string, providerId?: string): Promise<PendingCollection[]> {
  const rows = (await getSql()`
    SELECT a.id, a.start, a.patient_id, pa.full_name AS patient_name, a.provider_id, pr.name AS provider_name, a.reason, a.price,
      COALESCE((SELECT sum(c.total) FROM charges c WHERE c.appointment_id = a.id AND c.status = 'paid' AND c.kind = 'seña'), 0) AS deposits
    FROM appointments a
    JOIN patients pa ON pa.id = a.patient_id
    JOIN providers pr ON pr.id = a.provider_id
    WHERE a.organization_id = ${orgId} AND a.status = 'completed'
      AND substr(a.start, 1, 10) BETWEEN ${from} AND ${to}
      AND (${providerId ?? null}::text IS NULL OR a.provider_id = ${providerId ?? null})
      AND NOT EXISTS (SELECT 1 FROM charges c WHERE c.appointment_id = a.id AND c.status = 'paid' AND c.kind = 'cobro')
    ORDER BY a.start`) as unknown as Row[];
  return rows.map((r) => ({
    appointmentId: r.id as string,
    start: r.start as string,
    patientId: r.patient_id as string,
    patientName: r.patient_name as string,
    providerId: r.provider_id as string,
    providerName: r.provider_name as string,
    reason: r.reason as string,
    expected: Number(r.price ?? 0),
    deposits: Number(r.deposits),
  }));
}

// ---------------------------------------------------------------------------
// Resumen de ingresos (solo cobros no anulados)
// ---------------------------------------------------------------------------

export interface FinanceRow {
  /** `YYYY-MM-DD` (por día) o `YYYY-MM` (por mes). */
  period: string;
  consultas: number;
  practicas: number;
  productos: number;
  otros: number;
  total: number;
}

export interface FinanceSummary {
  from: string;
  to: string;
  by: "day" | "month";
  rows: FinanceRow[];
  totals: { consultas: number; practicas: number; productos: number; otros: number; total: number; charges: number };
  byMethod: { method: ChargeMethod; total: number }[];
  byProvider: { providerId: string | null; providerName: string; total: number }[];
  topItems: { name: string; kind: string; quantity: number; total: number }[];
}

export async function financeSummary(orgId: string, from: string, to: string, by: "day" | "month"): Promise<FinanceSummary> {
  const sql = getSql();
  const lines = (await sql`
    SELECT substr(c.created_at, 1, 10) AS d, ci.kind, ci.name, sum(ci.quantity) AS qty, sum(ci.amount) AS total
    FROM charges c JOIN charge_items ci ON ci.charge_id = c.id
    WHERE c.organization_id = ${orgId} AND c.status = 'paid' AND substr(c.created_at, 1, 10) BETWEEN ${from} AND ${to}
    GROUP BY 1, 2, 3`) as unknown as Row[];
  const heads = (await sql`
    SELECT c.method, c.provider_id, p.name AS provider_name, count(*) AS n, sum(c.total) AS total
    FROM charges c LEFT JOIN providers p ON p.id = c.provider_id
    WHERE c.organization_id = ${orgId} AND c.status = 'paid' AND substr(c.created_at, 1, 10) BETWEEN ${from} AND ${to}
    GROUP BY 1, 2, 3`) as unknown as Row[];

  const key = (d: string) => (by === "month" ? d.slice(0, 7) : d);
  const periods = new Map<string, FinanceRow>();
  const items = new Map<string, { name: string; kind: string; quantity: number; total: number }>();
  for (const r of lines) {
    const p = key(r.d as string);
    const x = periods.get(p) ?? { period: p, consultas: 0, practicas: 0, productos: 0, otros: 0, total: 0 };
    const t = Number(r.total);
    if (r.kind === "consulta") x.consultas += t;
    else if (r.kind === "tratamiento") x.practicas += t;
    else if (r.kind === "producto") x.productos += t;
    else x.otros += t;
    x.total += t;
    periods.set(p, x);
    const ik = `${r.kind}|${r.name}`;
    const it = items.get(ik) ?? { name: r.name as string, kind: r.kind as string, quantity: 0, total: 0 };
    it.quantity += Number(r.qty);
    it.total += t;
    items.set(ik, it);
  }
  const methods = new Map<ChargeMethod, number>();
  const providers = new Map<string, { providerId: string | null; providerName: string; total: number }>();
  let count = 0;
  for (const r of heads) {
    const t = Number(r.total);
    count += Number(r.n);
    methods.set(r.method as ChargeMethod, (methods.get(r.method as ChargeMethod) ?? 0) + t);
    const pk = (r.provider_id as string) ?? "";
    const cur = providers.get(pk) ?? { providerId: (r.provider_id as string) ?? null, providerName: (r.provider_name as string) ?? "Sin profesional", total: 0 };
    cur.total += t;
    providers.set(pk, cur);
  }
  const rows = [...periods.values()].sort((a, b) => a.period.localeCompare(b.period));
  const sum = (f: (r: FinanceRow) => number) => rows.reduce((n, r) => n + f(r), 0);
  return {
    from,
    to,
    by,
    rows,
    totals: {
      consultas: sum((r) => r.consultas),
      practicas: sum((r) => r.practicas),
      productos: sum((r) => r.productos),
      otros: sum((r) => r.otros),
      total: sum((r) => r.total),
      charges: count,
    },
    byMethod: [...methods].map(([method, total]) => ({ method, total })).sort((a, b) => b.total - a.total),
    byProvider: [...providers.values()].sort((a, b) => b.total - a.total),
    topItems: [...items.values()].sort((a, b) => b.total - a.total).slice(0, 10),
  };
}
