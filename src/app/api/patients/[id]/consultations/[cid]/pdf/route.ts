import { audit } from "@/lib/audit";
import { actorFromRequest } from "@/lib/auth/actor";
import { getPatient } from "@/lib/db/repo";
import { visitSheet } from "@/lib/domain/visit-sheet";
import { textPdf, type PdfBlock } from "@/lib/pdf";

const NOTE = [
  ["motivo", "Motivo de consulta"],
  ["subjetivo", "Subjetivo"],
  ["antecedentes", "Antecedentes"],
  ["examen", "Examen físico"],
  ["diagnostico", "Diagnóstico"],
  ["plan", "Plan"],
] as const;

/** La ficha de la visita en PDF (sin la transcripción). Mismo acceso que verla en pantalla. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string; cid: string }> }) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  const { id, cid } = await ctx.params;
  const r = await visitSheet(actor, id, cid);
  if (!r.ok) return Response.json({ error: r.error }, { status: r.status });
  const v = r.visit;
  const patient = await getPatient(id);

  const signed = new Date(v.signedAt).toLocaleString("es-AR", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "America/Argentina/Buenos_Aires",
  });
  const blocks: PdfBlock[] = [
    { text: "Ficha de la visita", size: 18, bold: true },
    { text: `${patient?.fullName ?? ""} · DNI ${patient?.dni ?? ""}`, size: 12 },
    { text: [v.providerName, v.specialty, v.organization].filter(Boolean).join(" · ") },
    { text: `Firmada el ${signed}` },
  ];
  if (patient?.allergies.length) blocks.push({ text: `Alergias: ${patient.allergies.join(", ")}`, bold: true, gap: 8 });
  for (const [key, label] of NOTE) {
    const text = v.note?.[key];
    if (text) blocks.push({ text: label, bold: true, gap: 12 }, { text });
  }
  if (v.documents.length) {
    blocks.push({ text: "Receta, órdenes y turnos", size: 13, bold: true, gap: 18 });
    for (const d of v.documents) {
      blocks.push({ text: [d.title, d.summary].filter(Boolean).join(" · "), bold: true, gap: 6 });
      if (d.detail.length) blocks.push({ text: d.detail.join("\n") });
    }
  }

  await audit({ action: "consultation.read", actor, resourceType: "consultation", resourceId: cid, patientId: id, detail: "pdf", req });
  return new Response(textPdf(blocks), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename="visita-${v.signedAt.slice(0, 10)}.pdf"`,
      "cache-control": "no-store",
    },
  });
}
