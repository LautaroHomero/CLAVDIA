import {
  coverageUsage,
  createOrgInsurer,
  deleteOrgInsurer,
  getInsurer,
  listInsurers,
  listOrgInsurers,
  upsertOrgInsurer,
  type Insurer,
  type InsurerKind,
  type OrgInsurer,
} from "@/lib/db/insurance-repo";
import { getPatient, listProviders, patientInOrg } from "@/lib/db/repo";
import { canEditCatalog } from "./billing";
import { checkCoverage, matchInsurer, normCoverage, type AcceptedInsurer, type CoverageCheck } from "./insurance-match";
import type { Actor } from "./types";

/**
 * Con qué obras sociales y prepagas atiende cada consultorio. Lo decide el consultorio: lo ve todo
 * el equipo y lo cambian los mismos que cambian precios (el admin y los roles que habilite;
 * recepción por defecto), porque el copago es parte de lo que se cobra.
 */

export type Result<T extends object = object> = ({ ok: true } & T) | { ok: false; error: string; status: number };
const fail = (error: string, status = 400) => ({ ok: false as const, error, status });

const KINDS: InsurerKind[] = ["obra_social", "prepaga"];
const MAX_COPAY = 10_000_000;

const staffOrg = (actor: Actor) => (actor.role !== "paciente" && actor.activeOrg ? actor.activeOrg.id : null);

/** Lo que el consultorio carga, en la forma que usa `checkCoverage`. */
export async function acceptedFor(orgId: string): Promise<AcceptedInsurer[]> {
  const [accepted, insurers] = await Promise.all([listOrgInsurers(orgId), listInsurers(orgId)]);
  const byId = new Map(insurers.map((i) => [i.id, i]));
  return accepted.map((a) => ({
    id: a.insurerId,
    name: a.name,
    aliases: byId.get(a.insurerId)?.aliases ?? [],
    organizationId: byId.get(a.insurerId)?.organizationId ?? null,
    providerIds: a.providerIds,
    copay: a.copay,
    notes: a.notes,
  }));
}

/** Catálogo para elegir: el común y, para el equipo, las que agregó su consultorio. */
export async function insurerCatalog(actor: Actor | null): Promise<{ insurers: { id: string; name: string; kind: InsurerKind }[] }> {
  const orgId = actor ? staffOrg(actor) : null;
  const list = await listInsurers(orgId ?? undefined);
  return { insurers: list.map(({ id, name, kind }) => ({ id, name, kind })) };
}

export interface OrgCoverageView {
  accepted: OrgInsurer[];
  /** De qué cobertura vienen los pacientes del consultorio, y si hoy se atiende. */
  usage: { insurerId: string | null; name: string; patients: number; accepted: boolean }[];
  canEdit: boolean;
  providers: { id: string; name: string }[];
}

export async function orgCoverage(actor: Actor): Promise<Result<OrgCoverageView>> {
  const orgId = staffOrg(actor);
  if (!orgId) return fail("Solo para el equipo del consultorio.", 403);
  const [accepted, acceptedRefs, usage, canEdit, providers] = await Promise.all([
    listOrgInsurers(orgId),
    acceptedFor(orgId),
    coverageUsage(orgId),
    canEditCatalog(actor),
    listProviders(orgId, { activeOnly: true }),
  ]);
  return {
    ok: true,
    accepted,
    usage: usage.map((u) => ({
      ...u,
      accepted:
        checkCoverage(acceptedRefs, null, { insurerId: u.insurerId, coverage: u.name }).status === "accepted",
    })),
    canEdit,
    providers: providers.map((p) => ({ id: p.id, name: p.name })),
  };
}

export interface SaveOrgInsurerInput {
  /** Una del catálogo. Si no viene, se usa `name`. */
  insurerId?: string;
  /** Nombre escrito: si es del catálogo se usa esa; si no, se agrega solo para este consultorio. */
  name?: string;
  kind?: InsurerKind;
  providerIds?: string[];
  copay?: number | null;
  notes?: string;
}

export async function saveOrgInsurer(actor: Actor, input: SaveOrgInsurerInput): Promise<Result<{ insurerId: string; created: boolean }>> {
  const orgId = staffOrg(actor);
  if (!orgId) return fail("Solo para el equipo del consultorio.", 403);
  if (!(await canEditCatalog(actor))) {
    return fail("No tenés permiso para cambiar con qué obras sociales atiende el consultorio. Pedile a un administrador.", 403);
  }

  const copay = input.copay ?? null;
  if (copay !== null && !(Number.isInteger(copay) && copay >= 0 && copay <= MAX_COPAY)) {
    return fail("El copago tiene que ser un importe en pesos, sin centavos.");
  }
  const notes = typeof input.notes === "string" ? input.notes.trim().slice(0, 200) : "";
  const providers = await listProviders(orgId);
  const ids = new Set(providers.map((p) => p.id));
  const providerIds = [...new Set(input.providerIds ?? [])];
  if (providerIds.some((id) => !ids.has(id))) return fail("Ese profesional no es de este consultorio.");

  let insurer: Insurer | undefined;
  let created = false;
  if (input.insurerId) {
    insurer = await getInsurer(input.insurerId);
    if (!insurer || (insurer.organizationId && insurer.organizationId !== orgId)) return fail("No encontré esa obra social.", 404);
  } else {
    const name = (input.name ?? "").trim().replace(/\s+/g, " ");
    if (name.length < 2 || name.length > 80) return fail("Escribí el nombre de la obra social o prepaga.");
    const all = await listInsurers(orgId);
    insurer = all.find((i) => normCoverage(i.name) === normCoverage(name)) ?? matchInsurer(name, all)?.insurer;
    if (!insurer) {
      const kind = input.kind && KINDS.includes(input.kind) ? input.kind : "obra_social";
      insurer = await createOrgInsurer(orgId, name, kind);
      created = true;
    }
  }

  await upsertOrgInsurer(orgId, { insurerId: insurer.id, providerIds, copay, notes });
  return { ok: true, insurerId: insurer.id, created };
}

export async function removeOrgInsurer(actor: Actor, insurerId: string): Promise<Result> {
  const orgId = staffOrg(actor);
  if (!orgId) return fail("Solo para el equipo del consultorio.", 403);
  if (!(await canEditCatalog(actor))) {
    return fail("No tenés permiso para cambiar con qué obras sociales atiende el consultorio. Pedile a un administrador.", 403);
  }
  return (await deleteOrgInsurer(orgId, insurerId)) ? { ok: true } : fail("El consultorio no tenía esa obra social.", 404);
}

/** Para recepción al dar un turno: ¿este profesional atiende la cobertura de este paciente? */
export async function coverageForBooking(
  actor: Actor,
  patientId: string,
  providerId: string | null,
): Promise<Result<{ check: CoverageCheck }>> {
  const orgId = staffOrg(actor);
  if (!orgId) return fail("Solo para el equipo del consultorio.", 403);
  if (!(await patientInOrg(patientId, orgId))) return fail("Ese paciente no está en este consultorio.", 403);
  const patient = await getPatient(patientId);
  if (!patient) return fail("Paciente no encontrado.", 404);
  const check = checkCoverage(await acceptedFor(orgId), providerId, {
    insurerId: patient.insurerId ?? null,
    coverage: patient.coverage,
  });
  return { ok: true, check };
}
