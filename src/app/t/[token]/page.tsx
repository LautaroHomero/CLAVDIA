import { verifyLink } from "@/lib/auth/action-link";
import { linkView } from "@/lib/domain/patient-journey";
import { Wordmark } from "@/app/ui";
import { LinkActions } from "./link-actions";
import { PhotoCapture } from "./photo-capture";
import { SharedEvolution, type SharedView } from "./shared-evolution";
import { audit } from "@/lib/audit";
import { countShareView, getShare, photosForShare } from "@/lib/db/progress-repo";
import { getOrganization, getProvider } from "@/lib/db/repo";
import { realNowIso } from "@/lib/domain/clock";
import { shareUsable } from "@/lib/domain/progress-share";

/** Enlace de fotos compartidas: null si venció, se revocó o ya no existe. Cuenta y audita cada vista. */
async function sharedView(shareId: string): Promise<SharedView | null> {
  const share = await getShare(shareId);
  const now = realNowIso();
  if (!share || !shareUsable(share, now)) return null;
  const [org, prov, photos] = await Promise.all([getOrganization(share.organizationId), getProvider(share.providerId), photosForShare(share.photoIds)]);
  await countShareView(share.id, now);
  await audit({ action: "patient.sharing", organizationId: share.organizationId, resourceType: "progress_share", resourceId: share.id, patientId: share.patientId, detail: "enlace abierto" });
  return { organization: org?.name ?? "", professional: prov?.name ?? "", expiresOn: share.expiresAt, photos };
}

export const dynamic = "force-dynamic";
/** El título depende de qué abre el link: un turno, las fotos compartidas o la cámara del celular. */
export async function generateMetadata({ params }: { params: Promise<{ token: string }> }) {
  const p = verifyLink((await params).token);
  const title = p?.k === "share" ? "Evolución de tu tratamiento · Klavdia" : p?.k === "foto" ? "Fotos de evolución · Klavdia" : "Tu turno · Klavdia";
  return { title, robots: { index: false } };
}

/**
 * Link de un toque (recordatorio u oferta de la lista de espera), sin login. Solo muestra: las
 * acciones van por POST desde los botones (los antivirus de mail abren los links solos).
 */
export default async function TurnoLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const p = verifyLink(token);
  const view = p && p.k !== "foto" && p.k !== "share" ? await linkView(p) : null;
  const shared = p?.k === "share" ? await sharedView(p.i) : null;

  return (
    <main className="mx-auto flex min-h-[100dvh] w-full max-w-[480px] flex-col gap-6 px-5 py-8">
      <Wordmark />
      {p?.k === "share" ? (
        shared ? (
          <SharedEvolution token={token} view={shared} />
        ) : (
          <p className="text-[15px] text-neutral-300">Este enlace venció o ya no está disponible. Pedile al consultorio uno nuevo.</p>
        )
      ) : p?.k === "foto" ? (
        <PhotoCapture token={token} treatment={p.t} angle={p.an} stage={p.s} hasRef={Boolean(p.r)} />
      ) : !view ? (
        <p className="text-[15px] text-neutral-300">Este link venció o no es válido. Abrí la app o escribile al consultorio.</p>
      ) : (
        <LinkActions token={token} view={view} />
      )}
    </main>
  );
}
