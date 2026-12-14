import { confirmDoc, openDoc, removeDoc } from "@/lib/domain/imported-docs";
import { authorizeDocs } from "../_auth";

type Ctx = { params: Promise<{ id: string; docId: string }> };

/** Abre el PDF: devuelve una URL firmada de vida corta. */
export async function GET(req: Request, ctx: Ctx) {
  const a = await authorizeDocs(req, ctx);
  if (a.error) return a.error;
  const { docId } = await ctx.params;
  const r = await openDoc(a.who, docId, req);
  return r.ok ? Response.json({ ok: true, url: r.url, filename: r.filename }) : Response.json({ error: r.error, code: r.code }, { status: r.status });
}

/** Paso 2: verifica lo que se subió (PDF válido, sin contraseña, tamaño, huella). `{ force: true }` acepta un duplicado. */
export async function POST(req: Request, ctx: Ctx) {
  const a = await authorizeDocs(req, ctx);
  if (a.error) return a.error;
  const { docId } = await ctx.params;
  const body = (await req.json().catch(() => ({}))) as { force?: unknown };
  const r = await confirmDoc(a.who, docId, body.force === true, req);
  return r.ok
    ? Response.json({ ok: true })
    : Response.json({ error: r.error, code: r.code, existing: r.existing }, { status: r.status });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const a = await authorizeDocs(req, ctx);
  if (a.error) return a.error;
  const { docId } = await ctx.params;
  const r = await removeDoc(a.who, docId, req);
  return r.ok ? Response.json({ ok: true }) : Response.json({ error: r.error }, { status: r.status });
}
