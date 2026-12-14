import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { isSafeLocalPath, localFile, localMode, verifyLocalSig } from "@/lib/storage/progress-storage";

/**
 * "Bucket" de desarrollo en disco (`.local-storage/`). Solo existe sin credenciales de R2 y fuera de
 * producción; las URLs vienen firmadas (HMAC + vencimiento) por `progress-storage.ts`.
 */
const MAX = 3_000_000;
const MAX_PDF = 50 * 1024 * 1024;

function check(req: Request, op: "put" | "get") {
  if (!localMode()) return null;
  const q = new URL(req.url).searchParams;
  const path = q.get("path") ?? "";
  return q.get("op") === op && isSafeLocalPath(path) && verifyLocalSig(op, path, Number(q.get("exp")), q.get("sig") ?? "") ? path : null;
}

export async function PUT(req: Request) {
  const path = check(req, "put");
  if (!path) return Response.json({ error: "No autorizado." }, { status: 403 });
  const bytes = Buffer.from(await req.arrayBuffer());
  if (bytes.length === 0 || bytes.length > (path.endsWith(".pdf") ? MAX_PDF : MAX)) return Response.json({ error: "Tamaño inválido." }, { status: 413 });
  await mkdir(dirname(localFile(path)), { recursive: true });
  await writeFile(localFile(path), bytes);
  return Response.json({ ok: true });
}

export async function GET(req: Request) {
  const path = check(req, "get");
  if (!path) return Response.json({ error: "No autorizado." }, { status: 403 });
  const bytes = await readFile(localFile(path)).catch(() => null);
  if (!bytes) return Response.json({ error: "No encontrada." }, { status: 404 });
  return new Response(new Uint8Array(bytes), { headers: { "content-type": path.endsWith(".pdf") ? "application/pdf" : "image/jpeg", "cache-control": "private, no-store" } });
}
