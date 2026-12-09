import { handlePaymentNotification } from "@/lib/domain/payments";
import { verifyWebhookSignature } from "@/lib/payments/mercadopago";

/**
 * Avisos de Mercado Pago (`notification_url` de cada preferencia, con `?org=`). Acepta el formato
 * nuevo (`type=payment`, `data.id`) y el viejo (`topic=payment`, `id`). Con MP_WEBHOOK_SECRET se
 * exige la firma; igual el pago siempre se vuelve a consultar a la API antes de cobrar nada.
 * Responde 200 rápido a lo que no es un pago, para que Mercado Pago no reintente de más.
 */
export async function POST(req: Request) {
  const url = new URL(req.url);
  const q = url.searchParams;
  const body = (await req.json().catch(() => ({}))) as { type?: string; topic?: string; data?: { id?: string | number } };
  const type = q.get("type") ?? q.get("topic") ?? body.type ?? body.topic;
  const dataId = String(q.get("data.id") ?? q.get("id") ?? body.data?.id ?? "");
  const orgId = q.get("org");
  if (type !== "payment" || !dataId || !orgId) return Response.json({ ok: true, ignored: true });

  const secret = process.env.MP_WEBHOOK_SECRET;
  if (secret && !verifyWebhookSignature({ signature: req.headers.get("x-signature"), requestId: req.headers.get("x-request-id"), dataId, secret })) {
    return Response.json({ ok: false, error: "Firma inválida." }, { status: 401 });
  }
  try {
    const r = await handlePaymentNotification(orgId, dataId);
    return Response.json({ ok: true, ...r });
  } catch (err) {
    // 500 → Mercado Pago reintenta más tarde (el cobro es idempotente).
    console.error("[mercadopago] webhook", err);
    return Response.json({ ok: false }, { status: 500 });
  }
}
