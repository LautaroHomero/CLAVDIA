import { ANGLE_LABEL, STAGE_LABEL } from "@/lib/progress-labels";
import { PrintButton } from "./print-button";

export interface SharedView {
  organization: string;
  professional: string;
  expiresOn: string;
  photos: { id: string; treatment: string; area: string; stage: keyof typeof STAGE_LABEL; angle: keyof typeof ANGLE_LABEL; takenOn: string }[];
}

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const fmt = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;

/** Lo que ve el paciente por el enlace: solo las fotos que el profesional eligió, con marca de agua. Se puede imprimir o guardar como PDF. */
export function SharedEvolution({ token, view }: { token: string; view: SharedView }) {
  const byTreatment = new Map<string, SharedView["photos"]>();
  for (const p of view.photos) byTreatment.set(p.treatment, [...(byTreatment.get(p.treatment) ?? []), p]);
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="font-display text-[22px]">Evolución de tu tratamiento</h1>
        <p className="mt-1 text-[14px] text-neutral-400">
          {view.professional} · {view.organization}
        </p>
        <p className="mt-1 text-[12.5px] text-neutral-500">Este enlace es solo para vos y vence el {fmt(view.expiresOn)}. No lo compartas.</p>
      </div>
      {[...byTreatment.entries()].map(([treatment, photos]) => (
        <section key={treatment} className="flex flex-col gap-3 break-inside-avoid">
          <h2 className="text-[16px] font-medium">
            {treatment}
            {photos[0].area && <span className="text-neutral-500"> · {photos[0].area}</span>}
          </h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {photos.map((p) => (
              <figure key={p.id} className="flex flex-col gap-1.5 break-inside-avoid">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/api/t/share?token=${encodeURIComponent(token)}&photo=${p.id}`}
                  alt={`${STAGE_LABEL[p.stage]} del ${fmt(p.takenOn)}`}
                  className="w-full rounded-xl bg-neutral-900"
                  loading="lazy"
                />
                <figcaption className="text-[13px] text-neutral-400">
                  {STAGE_LABEL[p.stage]} · {fmt(p.takenOn)} · {ANGLE_LABEL[p.angle]}
                </figcaption>
              </figure>
            ))}
          </div>
        </section>
      ))}
      <PrintButton />
    </div>
  );
}
