import { createHmac, timingSafeEqual } from "node:crypto";
import { authSecret } from "@/lib/auth/session";
import { getCatalogItem, catalogItemForReason } from "@/lib/db/billing-repo";
import {
  cancelIntent,
  claimIntent,
  deletePaymentAccount,
  getDepositPolicy,
  getIntent,
  getPaymentAccount,
  insertIntent,
  listIntents,
  pendingIntentForAppointment,
  savePaymentAccount,
  setDepositPolicy,
  setIntentCharge,
  setIntentPreference,
  setPaymentHold,
  type DepositPolicy,
  type PaymentIntent,
} from "@/lib/db/payments-repo";
import { cancelAppointmentById, getAppointment } from "@/lib/db/repo";
import type { ChargeLine } from "@/lib/db/charges-repo";
import { commitCharge, prepareCharge, type ChargeInput } from "@/lib/domain/charges";
import { localIsoOf, realNowIso, shiftIso } from "@/lib/domain/clock";
import { notifyAppointmentBooked } from "@/lib/domain/appointment-notifications";
import type { Actor, Appointment } from "@/lib/domain/types";
import * as mp from "@/lib/payments/mercadopago";

/**
 * Cobros online con Mercado Pago, modelo marketplace: cada consultorio conecta SU cuenta (OAuth) y
 * los pagos se crean con su token, así la plata va directo a él. Klavdia solo puede quedarse con
 * una comisión si se configura `MP_MARKETPLACE_FEE_PERCENT`.
 *
 *  · Link de pago: la secretaria arma el cobro como siempre (renglones, importe final) y en vez de
 *    cobrarlo en mostrador genera un link. Al aprobarse, el webhook graba el cobro.
 *  · Seña online: si el consultorio la pide, el turno que saca el paciente queda retenido
 *    `HOLD_MINUTES` esperando el pago; pagado, se confirma y se avisa; si no, se libera solo.
 *  · El webhook nunca se cree a sí mismo: el pago se consulta a la API con el token del consultorio
 *    y se cobra una sola vez por intento (`claimIntent`).
 */

export type Result<T> = ({ ok: true } & T) | { ok: false; error: string; status: number };
const fail = (error: string, status = 400): { ok: false; error: string; status: number } => ({ ok: false, error, status });

export const HOLD_MINUTES = 20;
const LINK_HOURS = 72;
const MP_WHO = { id: "mercadopago", name: "Mercado Pago", source: "manual" as const };

/** Hora local naive del consultorio → ISO con zona, como lo pide Mercado Pago. */
const toUtcIso = (localNaive: string) => {
  // localNaive está en hora del consultorio; se calcula el desfasaje real de ahora (sin horario de verano en AR).
  const now = new Date();
  const offsetMs = new Date(`${localIsoOf(now)}Z`).getTime() - now.getTime();
  return new Date(new Date(`${localNaive}Z`).getTime() - offsetMs).toISOString();
};

// ---------------------------------------------------------------------------
// Conexión de la cuenta (solo administradores)
// ---------------------------------------------------------------------------

const b64 = (v: Buffer | string) => Buffer.from(v).toString("base64url");
const stateMac = (body: string) => b64(createHmac("sha256", `mp-oauth:${authSecret()}`).update(body).digest());

/** `state` firmado del OAuth: a qué consultorio y quién conecta, vence en 15 min. */
export function signConnectState(orgId: string, userId: string): string {
  const body = b64(JSON.stringify({ o: orgId, u: userId, exp: Date.now() + 15 * 60_000 }));
  return `${body}.${stateMac(body)}`;
}

export function verifyConnectState(state: string): { orgId: string; userId: string } | null {
  const [body, sig] = state.split(".");
  if (!body || !sig) return null;
  const a = Buffer.from(sig);
  const b = Buffer.from(stateMac(body));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString()) as { o: string; u: string; exp: number };
    return p.exp > Date.now() ? { orgId: p.o, userId: p.u } : null;
  } catch {
    return null;
  }
}

const isAdmin = (actor: Actor) => actor.role !== "paciente" && Boolean(actor.activeOrg?.canAdmin);

export async function paymentSettings(actor: Actor): Promise<
  Result<{ configured: boolean; connected: boolean; liveMode: boolean; connectedAt: string | null; deposit: DepositPolicy; canManage: boolean }>
> {
  if (actor.role === "paciente" || !actor.activeOrg) return fail("No autorizado.", 403);
  const [acc, deposit] = await Promise.all([getPaymentAccount(actor.activeOrg.id), getDepositPolicy(actor.activeOrg.id)]);
  return {
    ok: true,
    configured: mp.mpConfigured(),
    connected: Boolean(acc),
    liveMode: acc?.liveMode ?? true,
    connectedAt: acc?.connectedAt ?? null,
    deposit,
    canManage: isAdmin(actor),
  };
}

export function connectUrl(actor: Actor): Result<{ url: string }> {
  if (!isAdmin(actor)) return fail("Solo un administrador puede conectar Mercado Pago.", 403);
  if (!mp.mpConfigured()) return fail("Falta configurar Mercado Pago en el servidor (MP_CLIENT_ID, MP_CLIENT_SECRET, APP_URL).", 503);
  return { ok: true, url: mp.authorizationUrl(signConnectState(actor.activeOrg!.id, actor.userId)) };
}

export async function completeConnection(code: string, state: string): Promise<Result<{ orgId: string }>> {
  const s = verifyConnectState(state);
  if (!s) return fail("El pedido de conexión venció o no es válido. Probá de nuevo.", 400);
  const t = await mp.exchangeCode(code);
  await savePaymentAccount(s.orgId, { mpUserId: t.userId, accessToken: t.accessToken, refreshToken: t.refreshToken, publicKey: t.publicKey, liveMode: t.liveMode, expiresAt: t.expiresAt }, s.userId);
  return { ok: true, orgId: s.orgId };
}

export async function disconnect(actor: Actor): Promise<Result<object>> {
  if (!isAdmin(actor)) return fail("Solo un administrador puede desconectar Mercado Pago.", 403);
  await deletePaymentAccount(actor.activeOrg!.id);
  return { ok: true };
}

/** Pura: valida la política de seña. */
export function validDepositPolicy(p: Partial<DepositPolicy>): DepositPolicy | string {
  const mode = p.mode === "required" ? "required" : p.mode === "off" ? "off" : null;
  const type = p.type === "fixed" ? "fixed" : p.type === "percent" ? "percent" : null;
  if (!mode || !type) return "Política de seña inválida.";
  const value = Number(p.value);
  if (!Number.isInteger(value) || value < 0) return "El valor de la seña tiene que ser un número entero.";
  if (type === "percent" && value > 100) return "El porcentaje va de 0 a 100.";
  if (mode === "required" && value === 0) return "Poné cuánto es la seña.";
  return { mode, type, value };
}

export async function updateDepositPolicy(actor: Actor, p: Partial<DepositPolicy>): Promise<Result<{ deposit: DepositPolicy }>> {
  if (!isAdmin(actor)) return fail("Solo un administrador puede cambiar la seña.", 403);
  const v = validDepositPolicy(p);
  if (typeof v === "string") return fail(v);
  if (v.mode === "required" && !(await getPaymentAccount(actor.activeOrg!.id))) return fail("Primero conectá Mercado Pago.", 409);
  await setDepositPolicy(actor.activeOrg!.id, v);
  return { ok: true, deposit: v };
}

/** Pura: cuánto es la seña de un turno de `expected` pesos (0 = no se pide). */
export function depositAmount(policy: DepositPolicy, expected: number): number {
  if (policy.mode !== "required" || expected <= 0) return 0;
  const raw = policy.type === "fixed" ? policy.value : Math.round((expected * policy.value) / 100);
  return Math.max(0, Math.min(raw, expected));
}

/** Token del consultorio, renovado si vence en menos de una semana. */
async function sellerToken(orgId: string): Promise<string | null> {
  const acc = await getPaymentAccount(orgId);
  if (!acc) return null;
  if (Date.parse(acc.expiresAt) - Date.now() > 7 * 86_400_000) return acc.accessToken;
  const t = await mp.refreshTokens(acc.refreshToken);
  await savePaymentAccount(orgId, { mpUserId: t.userId, accessToken: t.accessToken, refreshToken: t.refreshToken, publicKey: t.publicKey, liveMode: t.liveMode, expiresAt: t.expiresAt }, acc.connectedBy);
  return t.accessToken;
}

async function openIntent(
  orgId: string,
  who: { id: string; name: string },
  v: { kind: "cobro" | "seña"; appointmentId: string | null; patientId: string | null; providerId: string | null; lines: ChargeLine[]; title: string; expiresAt: string; backPath: string },
): Promise<Result<{ intentId: string; payUrl: string; amount: number }>> {
  const token = await sellerToken(orgId);
  if (!token) return fail("Este consultorio no tiene Mercado Pago conectado.", 409);
  const amount = v.lines.reduce((n, l) => n + l.amount, 0);
  if (amount <= 0) return fail("El link de pago tiene que ser por más de $0.");
  const intentId = await insertIntent(orgId, { ...v, amount }, who);
  try {
    const pref = await mp.createPreference(token, {
      intentId,
      organizationId: orgId,
      title: v.title,
      amount,
      expiresAtUtc: toUtcIso(v.expiresAt),
      backPath: `${v.backPath}${v.backPath.includes("?") ? "&" : "?"}pi=${intentId}`,
    });
    await setIntentPreference(intentId, pref.id, pref.payUrl);
    return { ok: true, intentId, payUrl: pref.payUrl, amount };
  } catch (err) {
    await cancelIntent(orgId, intentId);
    return fail(err instanceof Error ? `Mercado Pago: ${err.message}` : "No se pudo crear el link de pago.", 502);
  }
}

// ---------------------------------------------------------------------------
// Link de pago (recepción): el mismo cobro que en mostrador, pagado online
// ---------------------------------------------------------------------------

export async function createPaymentLink(actor: Actor, v: ChargeInput): Promise<Result<{ intentId: string; payUrl: string; amount: number }>> {
  const prep = await prepareCharge(actor, v);
  if (!prep.ok) return prep;
  const p = prep.prepared;
  const what = p.lines.map((l) => l.name).join(" + ");
  return openIntent(p.orgId, p.who, {
    kind: p.kind,
    appointmentId: p.appointment?.id ?? null,
    patientId: p.patientId,
    providerId: p.providerId,
    lines: p.lines,
    title: `${p.kind === "seña" ? "Seña · " : ""}${what} · ${actor.activeOrg?.name ?? ""}`,
    expiresAt: shiftIso(realNowIso(), LINK_HOURS * 60),
    backPath: "/pago",
  });
}

export async function pendingLinks(actor: Actor): Promise<Result<{ links: PaymentIntent[] }>> {
  if (actor.role === "paciente" || !actor.activeOrg) return fail("No autorizado.", 403);
  const now = realNowIso();
  return { ok: true, links: (await listIntents(actor.activeOrg.id, "pending")).filter((i) => i.expiresAt > now) };
}

export async function cancelPaymentLink(actor: Actor, intentId: string): Promise<Result<object>> {
  if (actor.role === "paciente" || !actor.activeOrg) return fail("No autorizado.", 403);
  return (await cancelIntent(actor.activeOrg.id, intentId)) ? { ok: true } : fail("Ese link ya no está pendiente.", 409);
}

// ---------------------------------------------------------------------------
// Seña online cuando el paciente reserva solo
// ---------------------------------------------------------------------------

/**
 * Llamar después de reservar como paciente (con `notify: false`). Si el consultorio pide seña,
 * retiene el turno y devuelve el link; si no, avisa la reserva como siempre y devuelve null.
 */
export async function startBookingDeposit(appt: Appointment, patientName: string): Promise<Result<{ payUrl: string | null; amount: number; holdUntil: string | null }>> {
  const [policy, acc] = await Promise.all([getDepositPolicy(appt.organizationId), getPaymentAccount(appt.organizationId)]);
  const amount = acc ? depositAmount(policy, appt.price) : 0;
  if (amount === 0) {
    await notifyAppointmentBooked(appt);
    return { ok: true, payUrl: null, amount: 0, holdUntil: null };
  }
  const holdUntil = shiftIso(realNowIso(), HOLD_MINUTES);
  await setPaymentHold(appt.id, holdUntil);
  const item = (appt.itemId ? await getCatalogItem(appt.organizationId, appt.itemId) : undefined) ?? (await catalogItemForReason(appt.providerId, appt.reason));
  const line: ChargeLine = {
    itemId: item?.id ?? null,
    name: item?.name ?? (appt.reason || "Consulta"),
    kind: item?.kind ?? "consulta",
    quantity: 1,
    listPrice: item?.amount ?? null,
    amount,
  };
  const r = await openIntent(appt.organizationId, { id: appt.patientId, name: patientName }, {
    kind: "seña",
    appointmentId: appt.id,
    patientId: appt.patientId,
    providerId: appt.providerId,
    lines: [line],
    title: `Seña · ${line.name} · ${appt.start.slice(8, 10)}/${appt.start.slice(5, 7)} ${appt.start.slice(11, 16)}`,
    expiresAt: holdUntil,
    backPath: "/?tab=turno",
  });
  if (!r.ok) {
    // Sin link no hay cómo pagar: se libera el horario en vez de dejarlo trabado.
    await cancelAppointmentById(appt.id);
    await setPaymentHold(appt.id, null);
    return r;
  }
  return { ok: true, payUrl: r.payUrl, amount, holdUntil };
}

/** El paciente vuelve a pagar una seña pendiente (mismo link mientras el turno siga retenido). */
export async function patientDepositLink(actor: Actor, appointmentId: string): Promise<Result<{ payUrl: string; amount: number; holdUntil: string }>> {
  if (actor.role !== "paciente" || !actor.patientId) return fail("Solo para pacientes.", 403);
  const a = await getAppointment(appointmentId);
  if (!a || a.patientId !== actor.patientId) return fail("Turno no encontrado.", 404);
  if (a.status !== "scheduled" || !a.paymentHoldUntil || a.paymentHoldUntil < realNowIso()) return fail("Ese turno ya no está esperando la seña.", 409);
  const i = await pendingIntentForAppointment(a.id, "seña");
  if (!i?.payUrl) return fail("No encontramos el link de pago. Sacá el turno de nuevo.", 404);
  return { ok: true, payUrl: i.payUrl, amount: i.amount, holdUntil: a.paymentHoldUntil };
}

// ---------------------------------------------------------------------------
// Webhook: pago aprobado → cobro
// ---------------------------------------------------------------------------

/**
 * Procesa un aviso de pago. Idempotente: Mercado Pago reintenta y manda varios avisos por pago.
 * Devuelve qué hizo (para el log), nunca tira por un pago ajeno o pendiente.
 */
export async function handlePaymentNotification(orgId: string, paymentId: string): Promise<{ result: string }> {
  const token = await sellerToken(orgId);
  if (!token) return { result: "sin-cuenta" };
  const pay = await mp.getPayment(token, paymentId);
  if (pay.status !== "approved") return { result: `estado-${pay.status}` };
  const intent = pay.externalReference ? await getIntent(pay.externalReference) : undefined;
  if (!intent || intent.organizationId !== orgId) return { result: "intento-desconocido" };
  if (intent.chargeId) return { result: "ya-cobrado" };
  if (pay.currency !== "ARS" || Math.round(pay.amount) !== intent.amount) return { result: "monto-distinto" };
  if (!(await claimIntent(intent.id, pay.id))) return { result: "ya-cobrado" };

  const appt = intent.appointmentId ? await getAppointment(intent.appointmentId) : undefined;
  const lateDeposit = intent.kind === "seña" && appt && appt.status === "cancelled";
  const r = await commitCharge(
    orgId,
    MP_WHO,
    {
      kind: intent.kind,
      appointment: appt ?? null,
      patientId: intent.patientId,
      providerId: intent.providerId,
      method: "mercadopago",
      note: `Mercado Pago #${pay.id}${lateDeposit ? " · llegó después de liberar el turno: reagendar o devolver" : ""}`,
      lines: intent.lines,
    },
    { strictStock: false },
  );
  if (!r.ok) return { result: `error-${r.error}` };
  await setIntentCharge(intent.id, r.chargeId);

  // Seña de una reserva retenida: el turno queda confirmado y recién ahora se avisa.
  if (intent.kind === "seña" && appt?.status === "scheduled" && appt.paymentHoldUntil) {
    await setPaymentHold(appt.id, null);
    await notifyAppointmentBooked({ ...appt, paymentHoldUntil: undefined });
  }
  return { result: "cobrado" };
}
