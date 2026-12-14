import { audit } from "@/lib/audit";
import type { Actor } from "@/lib/domain/types";
import { actorFromRequest } from "@/lib/auth/actor";
import { listImportBatches } from "@/lib/db/import-repo";
import {
  applyPatientImportFromCsv,
  checkImportInput,
  previewPatientImport,
} from "@/lib/domain/patient-import";

/**
 * Importación de pacientes desde un CSV. Solo quien administra el consultorio.
 *  GET            → últimas importaciones (para poder deshacerlas).
 *  POST {csv, filename, mode: "preview" | "apply"}
 * "apply" no confía en la vista previa: el servidor vuelve a calcular todo.
 */
async function adminActor(req: Request): Promise<{ error: Response } | { error?: undefined; actor: Actor; orgId: string }> {
  const actor = await actorFromRequest(req);
  if (!actor || actor.role === "paciente" || !actor.activeOrg) {
    return { error: Response.json({ ok: false, error: "No autorizado." }, { status: 401 }) };
  }
  if (!actor.activeOrg.canAdmin) {
    return {
      error: Response.json({ ok: false, error: "Solo la administración del consultorio puede importar pacientes." }, { status: 403 }),
    };
  }
  return { actor, orgId: actor.activeOrg.id };
}

export async function GET(req: Request) {
  const a = await adminActor(req);
  if (a.error) return a.error;
  return Response.json({ ok: true, batches: await listImportBatches(a.orgId) });
}

export async function POST(req: Request) {
  const a = await adminActor(req);
  if (a.error) return a.error;

  const body = (await req.json().catch(() => ({}))) as { csv?: unknown; filename?: unknown; mode?: unknown };
  const bad = checkImportInput(body.csv);
  if (bad) return Response.json(bad, { status: bad.code === "vacio" ? 400 : 413 });
  const csv = body.csv as string;

  if (body.mode === "apply") {
    const res = await applyPatientImportFromCsv(csv, typeof body.filename === "string" ? body.filename : "", {
      userId: a.actor.userId,
      name: a.actor.name,
      orgId: a.orgId,
    });
    if (!res.ok) return Response.json(res, { status: res.code === "en_curso" ? 409 : 400 });
    await audit({
      action: "import.patients",
      actor: a.actor,
      resourceType: "import_batch",
      resourceId: res.batchId,
      detail: `agregados=${res.added} yaEstaban=${res.alreadyHere} omitidos=${res.skipped}`,
      req,
    });
    return Response.json(res);
  }

  const preview = await previewPatientImport(csv, a.orgId);
  return Response.json(preview, { status: preview.ok ? 200 : 400 });
}
