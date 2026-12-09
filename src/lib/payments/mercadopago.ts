import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Cliente mínimo de la API de Mercado Pago (sin SDK): OAuth del consultorio, preferencias de
 * Checkout Pro, consulta de pagos y firma de webhooks. No sabe nada de Klavdia: eso es
 * `src/lib/domain/payments.ts`.
 *
 * Variables (ver .env.example): MP_CLIENT_ID, MP_CLIENT_SECRET, MP_WEBHOOK_SECRET,
 * MP_MARKETPLACE_FEE_PERCENT (comisión de Klavdia por pago; 0 = sin comisión), APP_URL.
 */

const API = "https://api.mercadopago.com";
const AUTH = "https://auth.mercadopago.com/authorization";

export class MercadoPagoError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export function mpConfigured(): boolean {
  return Boolean(process.env.MP_CLIENT_ID && process.env.MP_CLIENT_SECRET && process.env.APP_URL);
}

export const appUrl = () => (process.env.APP_URL ?? "").replace(/\/+$/, "");
export const oauthRedirectUri = () => `${appUrl()}/api/payments/mercadopago/callback`;

/** Adonde mandamos al admin para que autorice a Klavdia a cobrar con su cuenta. */
export function authorizationUrl(state: string): string {
  const q = new URLSearchParams({
    client_id: process.env.MP_CLIENT_ID ?? "",
    response_type: "code",
    platform_id: "mp",
    state,
    redirect_uri: oauthRedirectUri(),
  });
  return `${AUTH}?${q}`;
}

export interface MpTokens {
  accessToken: string;
  refreshToken: string;
  publicKey: string | null;
  userId: string;
  liveMode: boolean;
  /** ISO UTC. */
  expiresAt: string;
}

async function call<T>(path: string, init: RequestInit & { token?: string }): Promise<T> {
  const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json" };
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  const r = await fetch(`${API}${path}`, { ...init, headers: { ...headers, ...(init.headers as Record<string, string>) } });
  const body = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok) throw new MercadoPagoError(String(body.message ?? body.error ?? `Mercado Pago respondió ${r.status}`), r.status);
  return body as T;
}

function toTokens(b: Record<string, unknown>): MpTokens {
  const seconds = Number(b.expires_in ?? 0) || 180 * 86_400;
  return {
    accessToken: String(b.access_token),
    refreshToken: String(b.refresh_token),
    publicKey: (b.public_key as string) ?? null,
    userId: String(b.user_id),
    liveMode: b.live_mode !== false,
    expiresAt: new Date(Date.now() + seconds * 1000).toISOString(),
  };
}

export async function exchangeCode(code: string): Promise<MpTokens> {
  return toTokens(
    await call("/oauth/token", {
      method: "POST",
      body: JSON.stringify({
        client_id: process.env.MP_CLIENT_ID,
        client_secret: process.env.MP_CLIENT_SECRET,
        grant_type: "authorization_code",
        code,
        redirect_uri: oauthRedirectUri(),
      }),
    }),
  );
}

export async function refreshTokens(refreshToken: string): Promise<MpTokens> {
  return toTokens(
    await call("/oauth/token", {
      method: "POST",
      body: JSON.stringify({
        client_id: process.env.MP_CLIENT_ID,
        client_secret: process.env.MP_CLIENT_SECRET,
        grant_type: "refresh_token",
        refresh_token: refreshToken,
      }),
    }),
  );
}

/** Comisión de Klavdia por pago, en pesos enteros (0 si no hay). */
export function marketplaceFee(amount: number): number {
  const pct = Number(process.env.MP_MARKETPLACE_FEE_PERCENT ?? 0);
  return pct > 0 ? Math.floor((amount * pct) / 100) : 0;
}

export async function createPreference(
  sellerToken: string,
  v: { intentId: string; organizationId: string; title: string; amount: number; payerEmail?: string; expiresAtUtc: string; backPath: string },
): Promise<{ id: string; payUrl: string }> {
  const back = `${appUrl()}${v.backPath}`;
  const fee = marketplaceFee(v.amount);
  const r = await call<{ id: string; init_point: string; sandbox_init_point?: string }>("/checkout/preferences", {
    method: "POST",
    token: sellerToken,
    headers: { "x-idempotency-key": v.intentId },
    body: JSON.stringify({
      items: [{ id: v.intentId, title: v.title.slice(0, 250), quantity: 1, unit_price: v.amount, currency_id: "ARS" }],
      ...(v.payerEmail ? { payer: { email: v.payerEmail } } : {}),
      external_reference: v.intentId,
      notification_url: `${appUrl()}/api/payments/mercadopago/webhook?org=${encodeURIComponent(v.organizationId)}`,
      back_urls: { success: `${back}&pago=ok`, pending: `${back}&pago=pendiente`, failure: `${back}&pago=error` },
      auto_return: "approved",
      expires: true,
      expiration_date_to: v.expiresAtUtc,
      statement_descriptor: "KLAVDIA",
      ...(fee > 0 ? { marketplace_fee: fee } : {}),
    }),
  });
  return { id: r.id, payUrl: r.init_point };
}

export interface MpPayment {
  id: string;
  status: string;
  amount: number;
  currency: string;
  externalReference: string | null;
}

export async function getPayment(sellerToken: string, paymentId: string): Promise<MpPayment> {
  const r = await call<Record<string, unknown>>(`/v1/payments/${encodeURIComponent(paymentId)}`, { method: "GET", token: sellerToken });
  return {
    id: String(r.id),
    status: String(r.status),
    amount: Number(r.transaction_amount),
    currency: String(r.currency_id ?? "ARS"),
    externalReference: (r.external_reference as string) ?? null,
  };
}

/**
 * Firma de las notificaciones (`x-signature: ts=…,v1=…`): HMAC-SHA256 de
 * `id:{data.id};request-id:{x-request-id};ts:{ts};` con la clave secreta de la aplicación.
 * Aunque no haya firma o sea válida, el pago SIEMPRE se vuelve a consultar a la API: esto solo
 * evita que alguien nos haga consultar de más.
 */
export function verifyWebhookSignature(v: { signature: string | null; requestId: string | null; dataId: string; secret: string }): boolean {
  if (!v.signature) return false;
  const parts = Object.fromEntries(
    v.signature.split(",").map((p) => {
      const [k, ...rest] = p.trim().split("=");
      return [k, rest.join("=")];
    }),
  );
  if (!parts.ts || !parts.v1) return false;
  const id = /^[a-z0-9]+$/i.test(v.dataId) ? v.dataId.toLowerCase() : v.dataId;
  const manifest = `id:${id};${v.requestId ? `request-id:${v.requestId};` : ""}ts:${parts.ts};`;
  const expected = createHmac("sha256", v.secret).update(manifest).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(parts.v1);
  return a.length === b.length && timingSafeEqual(a, b);
}
