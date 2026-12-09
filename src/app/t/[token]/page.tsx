import { verifyLink } from "@/lib/auth/action-link";
import { linkView } from "@/lib/domain/patient-journey";
import { Wordmark } from "@/app/ui";
import { LinkActions } from "./link-actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Tu turno · Klavdia", robots: { index: false } };

/**
 * Link de un toque (recordatorio u oferta de la lista de espera), sin login. Solo muestra: las
 * acciones van por POST desde los botones (los antivirus de mail abren los links solos).
 */
export default async function TurnoLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const p = verifyLink(token);
  const view = p ? await linkView(p) : null;

  return (
    <main className="mx-auto flex min-h-[100dvh] w-full max-w-[480px] flex-col gap-6 px-5 py-8">
      <Wordmark />
      {!view ? (
        <p className="text-[15px] text-neutral-300">Este link venció o no es válido. Abrí la app o escribile al consultorio.</p>
      ) : (
        <LinkActions token={token} view={view} />
      )}
    </main>
  );
}
