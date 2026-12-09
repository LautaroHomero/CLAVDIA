import { randomUUID } from "node:crypto";
import { decryptField, encryptField } from "@/lib/crypto/field";
import { realNowIso } from "@/lib/domain/clock";
import type { ChargeKind, ChargeLine } from "./charges-repo";
import { getSql } from "./connection";

/** Datos de cobros online (Mercado Pago). Autorización y reglas: `src/lib/domain/payments.ts`. */

type Row = Record<string, unknown>;
const uid = (p: string) => `${p}_${randomUUID().slice(0, 8)}`;

export interface PaymentAccount {
  organizationId: string;
  mpUserId: string;
  accessToken: string;
  refreshToken: string;
  publicKey: string | null;
  liveMode: boolean;
  expiresAt: string;
  connectedBy: string;
  connectedAt: string;
}

export async function getPaymentAccount(orgId: string): Promise<PaymentAccount | undefined> {
  const [r] = (await getSql()`SELECT * FROM payment_accounts WHERE organization_id = ${orgId}`) as unknown as Row[];
  if (!r) return undefined;
  return {
    organizationId: r.organization_id as string,
    mpUserId: r.mp_user_id as string,
    accessToken: decryptField(r.access_token_enc as string) ?? "",
    refreshToken: decryptField(r.refresh_token_enc as string) ?? "",
    publicKey: (r.public_key as string) ?? null,
    liveMode: Boolean(r.live_mode),
    expiresAt: r.expires_at as string,
    connectedBy: r.connected_by as string,
    connectedAt: r.connected_at as string,
  };
}

export async function savePaymentAccount(
  orgId: string,
  v: { mpUserId: string; accessToken: string; refreshToken: string; publicKey: string | null; liveMode: boolean; expiresAt: string },
  connectedBy: string,
): Promise<void> {
  await getSql()`
    INSERT INTO payment_accounts (organization_id, mp_user_id, access_token_enc, refresh_token_enc, public_key, live_mode, expires_at, connected_by, connected_at)
    VALUES (${orgId}, ${v.mpUserId}, ${encryptField(v.accessToken)}, ${encryptField(v.refreshToken)}, ${v.publicKey}, ${v.liveMode},
            ${v.expiresAt}, ${connectedBy}, ${new Date().toISOString()})
    ON CONFLICT (organization_id) DO UPDATE SET
      mp_user_id = EXCLUDED.mp_user_id, access_token_enc = EXCLUDED.access_token_enc, refresh_token_enc = EXCLUDED.refresh_token_enc,
      public_key = EXCLUDED.public_key, live_mode = EXCLUDED.live_mode, expires_at = EXCLUDED.expires_at,
      connected_by = EXCLUDED.connected_by, connected_at = EXCLUDED.connected_at`;
}

export async function deletePaymentAccount(orgId: string): Promise<void> {
  await getSql()`DELETE FROM payment_accounts WHERE organization_id = ${orgId}`;
}

// ---------------------------------------------------------------------------
// Seña online del consultorio
// ---------------------------------------------------------------------------

export interface DepositPolicy {
  mode: "off" | "required";
  type: "percent" | "fixed";
  value: number;
}

export async function getDepositPolicy(orgId: string): Promise<DepositPolicy> {
  const [r] = (await getSql()`SELECT deposit_mode, deposit_type, deposit_value FROM organizations WHERE id = ${orgId}`) as unknown as Row[];
  return {
    mode: r?.deposit_mode === "required" ? "required" : "off",
    type: r?.deposit_type === "fixed" ? "fixed" : "percent",
    value: Number(r?.deposit_value ?? 0),
  };
}

export async function setDepositPolicy(orgId: string, p: DepositPolicy): Promise<void> {
  await getSql()`UPDATE organizations SET deposit_mode = ${p.mode}, deposit_type = ${p.type}, deposit_value = ${p.value} WHERE id = ${orgId}`;
}

// ---------------------------------------------------------------------------
// Intentos de pago (links)
// ---------------------------------------------------------------------------

export interface PaymentIntent {
  id: string;
  organizationId: string;
  kind: ChargeKind;
  appointmentId: string | null;
  patientId: string | null;
  patientName: string | null;
  providerId: string | null;
  amount: number;
  lines: ChargeLine[];
  title: string;
  status: "pending" | "approved" | "cancelled" | "expired";
  payUrl: string | null;
  mpPaymentId: string | null;
  chargeId: string | null;
  expiresAt: string;
  createdByName: string;
  createdAt: string;
}

const toIntent = (r: Row): PaymentIntent => ({
  id: r.id as string,
  organizationId: r.organization_id as string,
  kind: r.kind as ChargeKind,
  appointmentId: (r.appointment_id as string) ?? null,
  patientId: (r.patient_id as string) ?? null,
  patientName: (r.patient_name as string) ?? null,
  providerId: (r.provider_id as string) ?? null,
  amount: Number(r.amount),
  lines: JSON.parse(r.lines as string) as ChargeLine[],
  title: r.title as string,
  status: r.status as PaymentIntent["status"],
  payUrl: (r.pay_url as string) ?? null,
  mpPaymentId: (r.mp_payment_id as string) ?? null,
  chargeId: (r.charge_id as string) ?? null,
  expiresAt: r.expires_at as string,
  createdByName: r.created_by_name as string,
  createdAt: r.created_at as string,
});

export async function insertIntent(
  orgId: string,
  v: {
    kind: ChargeKind;
    appointmentId: string | null;
    patientId: string | null;
    providerId: string | null;
    amount: number;
    lines: ChargeLine[];
    title: string;
    expiresAt: string;
  },
  who: { id: string; name: string },
): Promise<string> {
  const id = uid("pin");
  await getSql()`
    INSERT INTO payment_intents (id, organization_id, kind, appointment_id, patient_id, provider_id, amount, lines, title, expires_at, created_by, created_by_name, created_at)
    VALUES (${id}, ${orgId}, ${v.kind}, ${v.appointmentId}, ${v.patientId}, ${v.providerId}, ${v.amount}, ${JSON.stringify(v.lines)}, ${v.title},
            ${v.expiresAt}, ${who.id}, ${who.name}, ${realNowIso()})`;
  return id;
}

export async function setIntentPreference(id: string, preferenceId: string, payUrl: string): Promise<void> {
  await getSql()`UPDATE payment_intents SET mp_preference_id = ${preferenceId}, pay_url = ${payUrl} WHERE id = ${id}`;
}

export async function getIntent(id: string): Promise<PaymentIntent | undefined> {
  const [r] = (await getSql()`
    SELECT i.*, p.full_name AS patient_name FROM payment_intents i LEFT JOIN patients p ON p.id = i.patient_id WHERE i.id = ${id}`) as unknown as Row[];
  return r ? toIntent(r) : undefined;
}

export async function listIntents(orgId: string, status: PaymentIntent["status"]): Promise<PaymentIntent[]> {
  const rows = (await getSql()`
    SELECT i.*, p.full_name AS patient_name FROM payment_intents i LEFT JOIN patients p ON p.id = i.patient_id
    WHERE i.organization_id = ${orgId} AND i.status = ${status} ORDER BY i.created_at DESC LIMIT 100`) as unknown as Row[];
  return rows.map(toIntent);
}

export async function pendingIntentForAppointment(appointmentId: string, kind: ChargeKind): Promise<PaymentIntent | undefined> {
  const [r] = (await getSql()`
    SELECT i.*, NULL::text AS patient_name FROM payment_intents i
    WHERE i.appointment_id = ${appointmentId} AND i.kind = ${kind} AND i.status = 'pending' AND i.expires_at > ${realNowIso()}
    ORDER BY i.created_at DESC LIMIT 1`) as unknown as Row[];
  return r ? toIntent(r) : undefined;
}

/**
 * Marca el intento como pagado una sola vez: devuelve false si otro aviso ya lo resolvió.
 * Un link vencido o anulado que igual se pagó también se cobra: la plata ya entró.
 */
export async function claimIntent(id: string, mpPaymentId: string): Promise<boolean> {
  const rows = (await getSql()`
    UPDATE payment_intents SET status = 'approved', mp_payment_id = ${mpPaymentId}, paid_at = ${realNowIso()}
    WHERE id = ${id} AND status <> 'approved' AND charge_id IS NULL RETURNING id`) as unknown as Row[];
  return rows.length > 0;
}

export async function setIntentCharge(id: string, chargeId: string): Promise<void> {
  await getSql()`UPDATE payment_intents SET charge_id = ${chargeId} WHERE id = ${id}`;
}

export async function cancelIntent(orgId: string, id: string): Promise<boolean> {
  const rows = (await getSql()`
    UPDATE payment_intents SET status = 'cancelled' WHERE id = ${id} AND organization_id = ${orgId} AND status = 'pending' RETURNING id`) as unknown as Row[];
  return rows.length > 0;
}

// ---------------------------------------------------------------------------
// Turnos retenidos esperando la seña
// ---------------------------------------------------------------------------

export async function setPaymentHold(appointmentId: string, until: string | null): Promise<void> {
  await getSql()`UPDATE appointments SET payment_hold_until = ${until} WHERE id = ${appointmentId}`;
}

/** Turnos cuya retención venció sin pago (siguen programados). */
export async function expiredHolds(now: string): Promise<{ id: string }[]> {
  return (await getSql()`
    SELECT id FROM appointments WHERE status = 'scheduled' AND payment_hold_until IS NOT NULL AND payment_hold_until < ${now}`) as unknown as { id: string }[];
}

export async function expireIntentsForAppointment(appointmentId: string): Promise<void> {
  await getSql()`UPDATE payment_intents SET status = 'expired' WHERE appointment_id = ${appointmentId} AND status = 'pending'`;
}
