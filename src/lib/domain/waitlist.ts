/*
 * Lista de espera: cuando se libera un horario (cancelación o reprogramación), se le ofrece a los
 * primeros que lo esperan. El primero que lo toma se lo queda (lo garantiza `bookSlot`: un horario
 * tomado no se vuelve a tomar). Sin IA, sin intervención de recepción.
 *
 * No importa `scheduling.ts` (scheduling llama acá): tomar la oferta vive en `patient-journey.ts`.
 * Nunca tira: si algo falla, el turno se canceló igual y la lista sigue para la próxima.
 */
import { linkUrl, signLink } from "@/lib/auth/action-link";
import { freeSlotAt, markOffered, waitingFor } from "@/lib/db/journey-repo";
import { getAppointment, getOrganization, getPatient, getProvider } from "@/lib/db/repo";
import { getNotifier } from "@/lib/notify";
import { sendPushToPatient } from "@/lib/notify/push";
import { minutesUntil } from "./clock";
import { fmtWhen } from "./appointment-notifications";
import type { Appointment } from "./types";

/** A cuántos se les avisa por horario liberado (el primero que toca, gana). */
const OFFER_TO = 3;
/** No vale la pena ofrecer un horario que empieza en menos de esto. */
const MIN_LEAD_MINUTES = 60;

export async function offerFreedSlot(freed: Pick<Appointment, "organizationId" | "providerId" | "patientId" | "start">): Promise<number> {
  try {
    const lead = minutesUntil(freed.start);
    if (lead < MIN_LEAD_MINUTES) return 0;
    const slot = await freeSlotAt(freed.providerId, freed.start);
    if (!slot) return 0;

    const candidates = await waitingFor(freed.organizationId, freed.providerId, freed.start.slice(0, 10), OFFER_TO * 2);
    const chosen = [];
    for (const w of candidates) {
      if (w.patientId === freed.patientId) continue;
      // Si ya tiene turno, solo le sirve si este es antes.
      if (w.appointmentId) {
        const current = await getAppointment(w.appointmentId);
        if (current?.status === "scheduled" && current.start <= freed.start) continue;
      }
      chosen.push(w);
      if (chosen.length === OFFER_TO) break;
    }
    if (!chosen.length) return 0;

    const [provider, org] = await Promise.all([getProvider(freed.providerId), getOrganization(freed.organizationId)]);
    const exp = Date.now() + lead * 60_000;
    for (const w of chosen) {
      const patient = await getPatient(w.patientId);
      if (!patient) continue;
      const link = linkUrl(signLink({ k: "oferta", w: w.id, s: slot.id, exp }));
      const when = fmtWhen(slot.start);
      await sendPushToPatient(w.patientId, {
        title: "Se liberó un turno",
        body: `${when} con ${provider?.name ?? "tu profesional"}. Tocá para tomarlo.`,
        url: link,
        tag: `oferta-${slot.id}`,
      }).catch(() => 0);
      if (patient.email) {
        await getNotifier()
          .send({
            channel: "email",
            to: patient.email,
            subject: `Se liberó un turno — ${org?.name ?? "Klavdia"}`,
            body:
              `Hola ${patient.fullName}:\n\nSe liberó un turno el ${when} con ${provider?.name ?? "tu profesional"}` +
              `${org ? ` en ${org.name}` : ""}.\n\nSi lo querés, tomalo acá: ${link}\n\n` +
              `Se lo ofrecimos a quienes estaban esperando: el primero que lo toma se lo queda.`,
          })
          .catch(() => undefined);
      }
    }
    await markOffered(chosen.map((w) => w.id));
    return chosen.length;
  } catch (err) {
    console.error("[waitlist] no se pudo ofrecer el horario:", err);
    return 0;
  }
}
