import { completeConnection } from "@/lib/domain/payments";

/** Vuelta del OAuth de Mercado Pago: cambia el código por los tokens del consultorio. */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const code = q.get("code");
  const state = q.get("state");
  const back = (status: string, msg?: string) =>
    Response.redirect(new URL(`/?mp=${status}${msg ? `&msg=${encodeURIComponent(msg)}` : ""}`, req.url), 303);
  if (!code || !state) return back("error", "Mercado Pago no devolvió la autorización.");
  try {
    const r = await completeConnection(code, state);
    return r.ok ? back("conectado") : back("error", r.error);
  } catch (err) {
    console.error("[mercadopago] callback", err);
    return back("error", "No se pudo conectar la cuenta de Mercado Pago.");
  }
}
