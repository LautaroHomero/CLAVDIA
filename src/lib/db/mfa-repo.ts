import { decryptField, encryptField } from "@/lib/crypto/field";
import { getSql } from "./connection";

/** Datos del segundo factor (TOTP + códigos de recuperación). La lógica criptográfica: `src/lib/auth/mfa.ts`. */

type Row = Record<string, unknown>;

export interface TotpState {
  /** Secreto en base32 (descifrado). null si nunca se empezó a activar. */
  secret: string | null;
  enabled: boolean;
  lastStep: number | null;
}

export async function getTotpState(userId: string): Promise<TotpState> {
  const [r] = (await getSql()`
    SELECT totp_secret, totp_enabled_at, totp_last_step FROM users WHERE id = ${userId}`) as unknown as Row[];
  return {
    secret: r?.totp_secret ? decryptField(r.totp_secret as string) : null,
    enabled: Boolean(r?.totp_enabled_at),
    lastStep: r?.totp_last_step === null || r?.totp_last_step === undefined ? null : Number(r.totp_last_step),
  };
}

/** Guarda un secreto nuevo SIN activarlo. No pisa un segundo factor ya activo. */
export async function beginTotpEnrollment(userId: string, secret: string): Promise<boolean> {
  const rows = (await getSql()`
    UPDATE users SET totp_secret = ${encryptField(secret)}, totp_last_step = NULL
    WHERE id = ${userId} AND totp_enabled_at IS NULL RETURNING id`) as unknown as Row[];
  return rows.length > 0;
}

/** Activa y deja los códigos de recuperación, todo junto. false si ya estaba activo o no hay secreto. */
export async function enableTotp(userId: string, step: number, recoveryHashes: string[]): Promise<boolean> {
  return getSql().begin(async (tx) => {
    const rows = (await tx`
      UPDATE users SET totp_enabled_at = now(), totp_last_step = ${step}
      WHERE id = ${userId} AND totp_enabled_at IS NULL AND totp_secret IS NOT NULL RETURNING id`) as unknown as Row[];
    if (rows.length === 0) return false;
    await tx`DELETE FROM mfa_recovery_codes WHERE user_id = ${userId}`;
    await tx`INSERT INTO mfa_recovery_codes ${tx(recoveryHashes.map((h) => ({ user_id: userId, code_hash: h })))}`;
    return true;
  });
}

/** Reserva el paso: true solo si es MAYOR al último usado (un código sirve una sola vez). */
export async function claimTotpStep(userId: string, step: number): Promise<boolean> {
  const rows = (await getSql()`
    UPDATE users SET totp_last_step = ${step}
    WHERE id = ${userId} AND totp_enabled_at IS NOT NULL AND (totp_last_step IS NULL OR totp_last_step < ${step})
    RETURNING id`) as unknown as Row[];
  return rows.length > 0;
}

/** Gasta un código de recuperación. true solo la primera vez. */
export async function consumeRecoveryCode(userId: string, codeHash: string): Promise<boolean> {
  const rows = (await getSql()`
    UPDATE mfa_recovery_codes SET used_at = now()
    WHERE id = (SELECT id FROM mfa_recovery_codes WHERE user_id = ${userId} AND code_hash = ${codeHash} AND used_at IS NULL LIMIT 1)
    RETURNING id`) as unknown as Row[];
  return rows.length > 0;
}

export async function replaceRecoveryCodes(userId: string, hashes: string[]): Promise<void> {
  await getSql().begin(async (tx) => {
    await tx`DELETE FROM mfa_recovery_codes WHERE user_id = ${userId}`;
    await tx`INSERT INTO mfa_recovery_codes ${tx(hashes.map((h) => ({ user_id: userId, code_hash: h })))}`;
  });
}

export async function recoveryCodesLeft(userId: string): Promise<number> {
  const [r] = (await getSql()`
    SELECT count(*)::int AS n FROM mfa_recovery_codes WHERE user_id = ${userId} AND used_at IS NULL`) as unknown as Row[];
  return Number(r?.n ?? 0);
}

/** Para soporte (script): quita el segundo factor y cierra las sesiones. La persona tendrá que volver a activarlo. */
/** La persona lo apaga desde Mi perfil: a diferencia de `resetTotp`, no cierra sus sesiones abiertas. */
export async function disableTotp(userId: string): Promise<void> {
  await getSql().begin(async (tx) => {
    await tx`UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = NULL WHERE id = ${userId}`;
    await tx`DELETE FROM mfa_recovery_codes WHERE user_id = ${userId}`;
  });
}

export async function resetTotp(userId: string): Promise<void> {
  await getSql().begin(async (tx) => {
    await tx`UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = NULL,
             sessions_valid_after = ${new Date()} WHERE id = ${userId}`;
    await tx`DELETE FROM mfa_recovery_codes WHERE user_id = ${userId}`;
  });
}
