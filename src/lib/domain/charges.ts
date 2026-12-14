import {
  CHARGE_METHODS,
  chargesForAppointment,
  financeSummary as queryFinanceSummary,
  getCharge,
  insertCharge,
  listCharges,
  listPendingCollections,
  markChargeVoided,
  type Charge,
  type ChargeKind,
  type ChargeLine,
  type ChargeMethod,
  type ChargeSource,
  type ChargeWho,
  type FinanceSummary,
  type LineKind,
  type PendingCollection,
} from "@/lib/db/charges-repo";
import { catalogItemForReason, getCatalogItem, type CatalogItem } from "@/lib/db/billing-repo";
import { getAppointment, getProvider, patientInOrg } from "@/lib/db/repo";
import { consumeStockFefo, getStockItem, restoreStockForCharge } from "@/lib/db/stock-repo";
import { canEditCatalog } from "@/lib/domain/billing";
import { todayIso } from "@/lib/domain/clock";
import { moveAppointmentFlow } from "@/lib/domain/scheduling";
import type { Actor, Appointment } from "@/lib/domain/types";

/**
 * Cobros: la única fuente de ingresos del consultorio. Una consulta, una práctica o una venta
 * es ingreso cuando se cobra, no cuando se agenda ni cuando se atiende.
 *
 *  · El turno trae un precio esperado (`appointments.price`, del catálogo): sirve para precargar
 *    el cobro. Quien cobra define el importe final de cada renglón: puede cambiar la práctica,
 *    sumar renglones o dejarlo en $0 (ej. un familiar del dueño).
 *  · Seña: se cobra antes de atender, atada al turno. El cobro final precarga el saldo.
 *  · Cobrar desde "Atendido" (`complete`) también cierra la atención.
 *
 * Quién puede qué:
 *  · cobrar: todo el staff (un médico, solo lo suyo);
 *  · anular un cobro: el admin y los roles habilitados en Prácticas y productos (recepción por defecto).
 */

export type Result<T> = ({ ok: true } & T) | { ok: false; error: string; status: number };
const fail = (error: string, status = 400): { ok: false; error: string; status: number } => ({ ok: false, error, status });

export type { Charge, ChargeKind, ChargeLine, ChargeMethod, FinanceSummary, PendingCollection };
export { CHARGE_METHODS };

const LINE_KINDS: LineKind[] = ["consulta", "tratamiento", "producto", "otro"];
const cleanText = (s: unknown) => (typeof s === "string" ? s.trim().replace(/\s+/g, " ") : "");
const isAmount = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 100_000_000;
const ymd = (s: unknown) => (typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined);

export interface LineInput {
  itemId?: string | null;
  name?: string;
  kind?: LineKind;
  quantity?: number;
  /** Importe final del renglón (ya multiplicado). Sin él, precio de lista × cantidad. */
  amount?: number;
}

/**
 * Arma los renglones de un cobro a partir de lo que mandó la pantalla y el catálogo (pura, sin base).
 * Un renglón del catálogo copia nombre, tipo y precio de lista; uno libre necesita nombre e importe.
 */
export function buildLines(
  inputs: LineInput[],
  catalog: Map<string, Pick<CatalogItem, "id" | "name" | "kind" | "amount" | "active" | "providerId">>,
  providerId: string | null,
): { ok: true; lines: ChargeLine[] } | { ok: false; error: string } {
  if (!Array.isArray(inputs) || inputs.length === 0) return { ok: false, error: "Agregá al menos un renglón al cobro." };
  if (inputs.length > 50) return { ok: false, error: "Demasiados renglones en un solo cobro." };
  const lines: ChargeLine[] = [];
  for (const [i, l] of inputs.entries()) {
    const n = i + 1;
    const quantity = l.quantity ?? 1;
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1000) return { ok: false, error: `Renglón ${n}: la cantidad tiene que ser un entero mayor a 0.` };
    if (l.amount !== undefined && !isAmount(l.amount)) return { ok: false, error: `Renglón ${n}: el importe tiene que ser un número entero de pesos, 0 o más.` };
    if (l.itemId) {
      const item = catalog.get(l.itemId);
      if (!item || !item.active) return { ok: false, error: `Renglón ${n}: ese ítem no está en la lista de precios.` };
      if (item.providerId && providerId && item.providerId !== providerId)
        return { ok: false, error: `Renglón ${n}: "${item.name}" es el precio de otro profesional.` };
      lines.push({
        itemId: item.id,
        name: item.name,
        kind: item.kind,
        quantity,
        listPrice: item.amount,
        amount: l.amount ?? item.amount * quantity,
      });
    } else {
      const name = cleanText(l.name);
      if (!name) return { ok: false, error: `Renglón ${n}: falta qué se cobra.` };
      if (l.amount === undefined) return { ok: false, error: `Renglón ${n}: falta el importe.` };
      const kind = l.kind && LINE_KINDS.includes(l.kind) ? l.kind : "otro";
      lines.push({ itemId: null, name: name.slice(0, 120), kind, quantity, listPrice: null, amount: l.amount });
    }
  }
  return { ok: true, lines };
}

/** Qué se puede cobrar según el estado del turno. */
export function chargeAllowed(kind: ChargeKind, status: Appointment["status"]): string | null {
  if (kind === "seña") return status === "scheduled" ? null : "La seña se cobra antes de atender, con el turno todavía programado.";
  return status === "scheduled" || status === "in-progress" || status === "completed"
    ? null
    : `No se puede cobrar un turno ${status === "cancelled" ? "cancelado" : status === "no-show" ? "ausente" : "cerrado sin atención"}.`;
}

interface Ctx {
  orgId: string;
  who: ChargeWho;
}

function staffCtx(actor: Actor, source: ChargeSource): Ctx | undefined {
  if (actor.role === "paciente" || !actor.activeOrg) return undefined;
  return { orgId: actor.activeOrg.id, who: { id: actor.userId, name: actor.name, source } };
}

const ownProvider = (actor: Actor) => (actor.role === "medico" ? actor.activeOrg?.providerId ?? null : null);

export interface ChargeInput {
  kind?: ChargeKind;
  appointmentId?: string | null;
  patientId?: string | null;
  providerId?: string | null;
  lines: LineInput[];
}

export interface PreparedCharge {
  orgId: string;
  who: ChargeWho;
  kind: ChargeKind;
  appointment: Appointment | undefined;
  patientId: string | null;
  providerId: string | null;
  lines: ChargeLine[];
}

/**
 * Valida un cobro (quién, sobre qué turno, qué renglones) sin grabarlo. La usan el cobro en
 * mostrador y el link de pago de Mercado Pago, así las reglas son las mismas.
 */
export async function prepareCharge(actor: Actor, v: ChargeInput, source: ChargeSource = "manual"): Promise<Result<{ prepared: PreparedCharge }>> {
  const ctx = staffCtx(actor, source);
  if (!ctx) return fail("Solo el equipo del consultorio puede cobrar.", 403);
  const kind: ChargeKind = v.kind === "seña" ? "seña" : "cobro";
  const mine = ownProvider(actor);

  let appt: Appointment | undefined;
  if (v.appointmentId) {
    appt = await getAppointment(v.appointmentId);
    if (!appt || appt.organizationId !== ctx.orgId) return fail("Turno no encontrado.", 404);
    if (mine && appt.providerId !== mine) return fail("Ese turno no es de tu agenda.", 403);
    const why = chargeAllowed(kind, appt.status);
    if (why) return fail(why, 409);
  } else if (kind === "seña") {
    return fail("La seña va atada a un turno.");
  }

  const patientId = appt?.patientId ?? v.patientId ?? null;
  if (patientId && !appt && !(await patientInOrg(patientId, ctx.orgId))) return fail("Paciente no encontrado en este consultorio.", 404);
  let providerId = appt?.providerId ?? v.providerId ?? mine;
  if (mine && providerId !== mine) return fail("Solo podés cobrar lo tuyo.", 403);
  if (providerId) {
    const p = await getProvider(providerId);
    if (!p || p.organizationId !== ctx.orgId) return fail("Profesional no encontrado en este consultorio.", 404);
    providerId = p.id;
  }

  const ids = [...new Set((v.lines ?? []).map((l) => l?.itemId).filter((x): x is string => Boolean(x)))];
  const catalog = new Map<string, CatalogItem>();
  for (const id of ids) {
    const it = await getCatalogItem(ctx.orgId, id);
    if (it) catalog.set(id, it);
  }
  const built = buildLines(v.lines ?? [], catalog, providerId);
  if (!built.ok) return fail(built.error);
  return { ok: true, prepared: { orgId: ctx.orgId, who: ctx.who, kind, appointment: appt, patientId, providerId, lines: built.lines } };
}

export async function createCharge(
  actor: Actor,
  v: ChargeInput & {
    method: ChargeMethod;
    note?: string;
    /** Cobrar desde "Atendido": si el turno está en consulta, además lo cierra como atendido. */
    complete?: boolean;
  },
  source: ChargeSource = "manual",
): Promise<Result<{ chargeId: string; total: number; completed: boolean }>> {
  if (!CHARGE_METHODS.includes(v.method)) return fail("Elegí el medio de pago.");
  const prep = await prepareCharge(actor, v, source);
  if (!prep.ok) return prep;
  const { orgId, who, kind, appointment: appt, patientId, providerId, lines } = prep.prepared;

  const r = await commitCharge(
    orgId,
    who,
    { kind, appointment: appt, patientId, providerId, method: v.method, note: cleanText(v.note).slice(0, 500), lines },
    { strictStock: true },
  );
  if (!r.ok) return r;

  let completed = false;
  if (kind === "cobro" && v.complete && appt?.status === "in-progress") {
    const m = await moveAppointmentFlow(appt.id, "completed");
    completed = m.ok;
  }
  return { ok: true, chargeId: r.chargeId, total: r.total, completed };
}

/**
 * Graba un cobro ya validado: lo inserta y descuenta el stock de los productos vinculados.
 * La usan el cobro manual (`createCharge`) y el pago online confirmado (`payments.ts`).
 * `strictStock`: si falta stock, no se cobra (mostrador). En un pago online la plata ya entró:
 * se registra igual y se descuenta lo que haya.
 */
export async function commitCharge(
  orgId: string,
  who: ChargeWho,
  v: {
    kind: ChargeKind;
    appointment?: Pick<Appointment, "id"> | null;
    patientId: string | null;
    providerId: string | null;
    method: ChargeMethod;
    note: string;
    lines: ChargeLine[];
  },
  opts: { strictStock: boolean },
): Promise<Result<{ chargeId: string; total: number }>> {
  const stockNeeds = new Map<string, number>();
  for (const l of v.lines) {
    const st = l.itemId ? (await getCatalogItem(orgId, l.itemId))?.stockItemId : null;
    if (st) stockNeeds.set(st, (stockNeeds.get(st) ?? 0) + l.quantity);
  }
  if (opts.strictStock) {
    for (const [stockId, qty] of stockNeeds) {
      const s = await getStockItem(orgId, stockId);
      if (!s) return fail("Un producto vinculado al stock ya no existe.", 409);
      if (s.available < qty) return fail(`No alcanza el stock de "${s.name}": hay ${s.available} y querés cobrar ${qty}.`, 409);
    }
  }

  const { id, total } = await insertCharge(
    orgId,
    { kind: v.kind, appointmentId: v.appointment?.id ?? null, patientId: v.patientId, providerId: v.providerId, method: v.method, note: v.note, lines: v.lines },
    who,
  );

  for (const [stockId, qty] of stockNeeds) {
    const r = await consumeStockFefo(
      orgId,
      { itemId: stockId, quantity: qty, reason: "uso", note: "Venta", chargeId: id, appointmentId: v.appointment?.id },
      { id: who.id, name: who.name, source: who.source },
    );
    if (r.shortfall > 0 && opts.strictStock) {
      // Otro descuento se coló entre el chequeo y acá: se deshace todo para no vender de más.
      await restoreStockForCharge(orgId, id, { id: who.id, name: who.name, source: who.source });
      await markChargeVoided(orgId, id, "Stock insuficiente al confirmar", who);
      return fail("Se acabó el stock mientras se cobraba. Probá de nuevo.", 409);
    }
  }
  return { ok: true, chargeId: id, total };
}

export async function voidCharge(actor: Actor, chargeId: string, reason: string, source: ChargeSource = "manual"): Promise<Result<{ restoredUnits: number }>> {
  const ctx = staffCtx(actor, source);
  if (!ctx) return fail("Solo el equipo del consultorio puede anular cobros.", 403);
  if (!(await canEditCatalog(actor))) return fail("No tenés permiso para anular cobros. Pedile a un administrador.", 403);
  const why = cleanText(reason);
  if (!why) return fail("Indicá el motivo de la anulación.");
  const c = await getCharge(ctx.orgId, chargeId);
  if (!c) return fail("Cobro no encontrado.", 404);
  const mine = ownProvider(actor);
  if (mine && c.providerId !== mine) return fail("Ese cobro no es tuyo.", 403);
  if (!(await markChargeVoided(ctx.orgId, chargeId, why, ctx.who))) return fail("Ese cobro ya estaba anulado.", 409);
  const restoredUnits = await restoreStockForCharge(ctx.orgId, chargeId, { id: ctx.who.id, name: ctx.who.name, source });
  return { ok: true, restoredUnits };
}

/** Cobros de un rango (por defecto, hoy). El médico ve lo suyo y lo que cargó él. */
export async function chargesList(actor: Actor, from?: string, to?: string): Promise<Result<{ charges: Charge[] }>> {
  const ctx = staffCtx(actor, "manual");
  if (!ctx) return fail("Solo el equipo del consultorio puede ver los cobros.", 403);
  const f = from === undefined ? todayIso() : ymd(from);
  const t = to === undefined ? f : ymd(to);
  if (!f || !t || f > t) return fail("Fechas inválidas: usá AAAA-MM-DD.");
  const all = await listCharges(ctx.orgId, f, t);
  const mine = ownProvider(actor);
  return { ok: true, charges: mine ? all.filter((c) => c.providerId === mine || c.createdBy === actor.userId) : all };
}

/** Turnos atendidos sin cobrar (por defecto, de los últimos 30 días hasta hoy). */
export async function pendingCollections(actor: Actor, from?: string, to?: string): Promise<Result<{ pending: PendingCollection[] }>> {
  const ctx = staffCtx(actor, "manual");
  if (!ctx) return fail("Solo el equipo del consultorio puede ver los cobros.", 403);
  const today = todayIso();
  const def = new Date(`${today}T12:00:00`);
  def.setDate(def.getDate() - 30);
  const f = from === undefined ? def.toISOString().slice(0, 10) : ymd(from);
  const t = to === undefined ? today : ymd(to);
  if (!f || !t || f > t) return fail("Fechas inválidas: usá AAAA-MM-DD.");
  return { ok: true, pending: await listPendingCollections(ctx.orgId, f, t, ownProvider(actor) ?? undefined) };
}

/**
 * Lo que hace falta para cobrar un turno: precio esperado, señas y cobros previos, y los renglones
 * sugeridos (la práctica del turno por el saldo). La pantalla los muestra editables.
 */
export async function appointmentBalance(
  actor: Actor,
  appointmentId: string,
): Promise<
  Result<{
    appointment: { id: string; start: string; reason: string; status: Appointment["status"]; patientId: string; providerId: string };
    expected: number;
    deposits: number;
    paid: number;
    balance: number;
    charges: Charge[];
    suggested: LineInput & { name: string; listPrice: number | null };
  }>
> {
  const ctx = staffCtx(actor, "manual");
  if (!ctx) return fail("Solo el equipo del consultorio puede cobrar.", 403);
  const a = await getAppointment(appointmentId);
  if (!a || a.organizationId !== ctx.orgId) return fail("Turno no encontrado.", 404);
  const mine = ownProvider(actor);
  if (mine && a.providerId !== mine) return fail("Ese turno no es de tu agenda.", 403);

  const charges = await chargesForAppointment(ctx.orgId, a.id);
  const live = charges.filter((c) => c.status === "paid");
  const deposits = live.filter((c) => c.kind === "seña").reduce((n, c) => n + c.total, 0);
  const paid = live.filter((c) => c.kind === "cobro").reduce((n, c) => n + c.total, 0);
  const item = (a.itemId ? await getCatalogItem(ctx.orgId, a.itemId) : undefined) ?? (await catalogItemForReason(a.providerId, a.reason));
  const expected = a.price || item?.amount || 0;
  const balance = Math.max(expected - deposits - paid, 0);
  const suggested =
    item && item.active
      ? { itemId: item.id, name: item.name, kind: item.kind as LineKind, quantity: 1, listPrice: item.amount, amount: balance }
      : { itemId: null, name: a.reason || "Consulta", kind: "consulta" as LineKind, quantity: 1, listPrice: null, amount: balance };
  return {
    ok: true,
    appointment: { id: a.id, start: a.start, reason: a.reason, status: a.status, patientId: a.patientId, providerId: a.providerId },
    expected,
    deposits,
    paid,
    balance,
    charges,
    suggested,
  };
}

/** Resumen de ingresos por día o por mes (solo admin). */
export async function financeOverview(
  actor: Actor,
  v: { from?: string; to?: string; by?: "day" | "month" },
): Promise<Result<{ summary: FinanceSummary }>> {
  if (actor.role === "paciente" || !actor.activeOrg?.canAdmin) return fail("Los resúmenes de ingresos son solo para administradores.", 403);
  const by = v.by === "month" ? "month" : "day";
  const today = todayIso();
  const defFrom = by === "month" ? `${Number(today.slice(0, 4)) - 1}-${today.slice(5, 7)}-01` : `${today.slice(0, 7)}-01`;
  const from = v.from === undefined ? defFrom : ymd(v.from);
  const to = v.to === undefined ? today : ymd(v.to);
  if (!from || !to) return fail("Fechas inválidas: usá AAAA-MM-DD.");
  if (from > to) return fail("La fecha 'desde' es posterior a 'hasta'.");
  if ((new Date(to).getTime() - new Date(from).getTime()) / 86_400_000 > 800) return fail("El rango máximo es de unos 2 años.");
  return { ok: true, summary: await queryFinanceSummary(actor.activeOrg.id, from, to, by) };
}
