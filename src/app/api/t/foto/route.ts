import { verifyLink, type LinkPayload } from "@/lib/auth/action-link";
import { getPhotoOwner, getPhotoFile } from "@/lib/db/progress-repo";
import { confirmUpload, prepareUpload } from "@/lib/domain/progress-upload";
import { createSignedReadUrl } from "@/lib/storage/progress-storage";

type FotoLink = Extract<LinkPayload, { k: "foto" }>;

const fotoLink = (token: unknown): FotoLink | null => {
  const p = typeof token === "string" ? verifyLink(token) : null;
  return p?.k === "foto" ? p : null;
};
const who = (p: FotoLink) => ({ organizationId: p.o, patientId: p.p, providerId: p.v, userId: p.u, role: "medico" });
const expired = () => Response.json({ error: "El QR venció. Generá uno nuevo desde la computadora." }, { status: 401 });

/**
 * Cámara del celular (sin login: el token del QR es la credencial, acotada a este paciente y a ~20 min).
 * POST { token, action: "prepare" | "confirm", photoId? } — la metadata (tratamiento, ángulo, momento…) viene
 * dentro del token, la decidió el profesional en la computadora.
 */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { token?: unknown; action?: unknown; photoId?: unknown; width?: unknown; height?: unknown };
  const p = fotoLink(body.token);
  if (!p) return expired();

  if (body.action === "prepare") {
    const r = await prepareUpload(
      who(p),
      {
        treatment: p.t, area: p.ar, angle: p.an, stage: p.s, takenOn: p.d, visibleToPatient: p.vis,
        consultationId: p.c, consent: false, width: body.width, height: body.height,
      },
      req,
    );
    return r.ok ? Response.json({ ok: true, photoId: r.photo.id, uploads: r.uploads }) : Response.json({ error: r.error, code: r.code }, { status: r.status });
  }
  if (body.action === "confirm" && typeof body.photoId === "string") {
    const r = await confirmUpload(who(p), body.photoId, req);
    return r.ok ? Response.json({ ok: true }) : Response.json({ error: r.error }, { status: r.status });
  }
  return Response.json({ error: "Acción no válida." }, { status: 400 });
}

/** La foto anterior (contorno de la cámara): redirige a una URL firmada de ~60 s. Solo la que el token nombra. */
export async function GET(req: Request) {
  const p = fotoLink(new URL(req.url).searchParams.get("token"));
  if (!p) return expired();
  const owner = p.r ? await getPhotoOwner(p.r) : null;
  if (!owner || !owner.uploaded || owner.patientId !== p.p || owner.organizationId !== p.o || owner.providerId !== p.v) {
    return Response.json({ error: "Sin foto anterior." }, { status: 404 });
  }
  const file = await getPhotoFile(owner.id, "full");
  const headers = { "cache-control": "private, no-store", "x-content-type-options": "nosniff" };
  if (file?.path) {
    const url = await createSignedReadUrl(file.path);
    if (url) return new Response(null, { status: 302, headers: { location: url, ...headers } });
  }
  if (file?.bytes) return new Response(new Uint8Array(file.bytes), { headers: { "content-type": file.mime, ...headers } });
  return Response.json({ error: "Sin foto anterior." }, { status: 404 });
}
