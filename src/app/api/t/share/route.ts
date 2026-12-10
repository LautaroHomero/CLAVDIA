import { audit } from "@/lib/audit";
import { verifyLink } from "@/lib/auth/action-link";
import { getPhotoFile, getShare } from "@/lib/db/progress-repo";
import { getOrganization } from "@/lib/db/repo";
import { realNowIso } from "@/lib/domain/clock";
import { shareUsable, watermarkText } from "@/lib/domain/progress-share";
import { downloadObject } from "@/lib/storage/progress-storage";
import { watermarkJpeg } from "@/lib/watermark";

export const maxDuration = 30;

const gone = () => Response.json({ error: "Este enlace venció o ya no está disponible." }, { status: 410 });

/**
 * Una foto del enlace compartido, SIEMPRE con marca de agua (consultorio + "solo para el paciente" + vencimiento).
 * GET ?token=…&photo=ph_… — sin login: el enlace es la credencial, y la fila lo puede revocar. Solo sirve las fotos
 * que el profesional eligió al crearlo.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const p = verifyLink(url.searchParams.get("token") ?? "");
  if (!p || p.k !== "share") return gone();
  const share = await getShare(p.i);
  if (!share || !shareUsable(share, realNowIso())) return gone();
  const photoId = url.searchParams.get("photo") ?? "";
  if (!share.photoIds.includes(photoId)) return Response.json({ error: "Foto no encontrada." }, { status: 404 });

  const file = await getPhotoFile(photoId, "full");
  const bytes = file?.path ? await downloadObject(file.path) : (file?.bytes ?? null);
  if (!bytes) return Response.json({ error: "Foto no encontrada." }, { status: 404 });
  const org = await getOrganization(share.organizationId);
  const marked = await watermarkJpeg(bytes, watermarkText(org?.name ?? "", share.expiresAt));
  await audit({ action: "patient.sharing", organizationId: share.organizationId, resourceType: "progress_share", resourceId: share.id, patientId: share.patientId, detail: "foto vista por enlace", req });
  return new Response(new Uint8Array(marked), {
    headers: { "content-type": "image/jpeg", "cache-control": "private, no-store", "x-content-type-options": "nosniff" },
  });
}
