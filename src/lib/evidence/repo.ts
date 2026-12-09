import { getSql, type Sql } from "@/lib/db/connection";
import type { EvidenceChunk } from "./types";

/** Acceso a datos de la base de evidencia. Es global (no lleva organization_id): ver 0033_evidence.sql. */

type Row = Record<string, unknown>;

const today = () => new Date().toISOString().slice(0, 10);

/** Fragmentos de fuentes vigentes de una especialidad que coinciden con la consulta, los mejores primero. */
export async function searchChunks(specialty: string, tsquery: string, limit: number, minRank: number): Promise<EvidenceChunk[]> {
  const sql = getSql();
  const rows = (await sql`
    SELECT c.id, c.topic, c.recommendation, c.grade, c.locator,
           s.title, s.publisher, s.url, s.published_on, s.review_due_on,
           ts_rank_cd(c.tsv, q) AS rank
    FROM evidence_chunks c
    JOIN evidence_sources s ON s.id = c.source_id,
         to_tsquery('spanish', ${tsquery}) q
    WHERE c.specialty = ${specialty} AND s.active AND s.superseded_by IS NULL AND c.tsv @@ q
    ORDER BY rank DESC
    LIMIT ${limit}
  `) as unknown as Row[];
  const now = today();
  return rows
    .filter((r) => Number(r.rank) >= minRank)
    .map((r) => ({
      chunkId: r.id as string,
      topic: r.topic as string,
      recommendation: r.recommendation as string,
      grade: r.grade as string,
      locator: r.locator as string,
      source: r.title as string,
      publisher: r.publisher as string,
      url: r.url as string,
      year: (r.published_on as string).slice(0, 4),
      stale: (r.review_due_on as string) < now,
    }));
}

/** Cuántos fragmentos vigentes hay de una especialidad (para no buscar donde no hay nada cargado). */
export async function countChunks(specialty: string): Promise<number> {
  const rows = (await getSql()`
    SELECT count(*)::int AS n FROM evidence_chunks c JOIN evidence_sources s ON s.id = c.source_id
    WHERE c.specialty = ${specialty} AND s.active AND s.superseded_by IS NULL
  `) as unknown as { n: number }[];
  return rows[0]?.n ?? 0;
}

export interface SourceInput {
  id: string;
  specialty: string;
  title: string;
  publisher: string;
  kind: "guia_local" | "guia_internacional" | "revision_sistematica" | "consenso" | "regulatorio";
  url: string;
  publishedOn: string;
  version: string;
  country: string;
  licenseNote: string;
  reviewedBy: string;
  reviewedOn: string;
  reviewDueOn: string;
  chunks: { topic: string; recommendation: string; grade: string; locator: string }[];
}

/** Carga (o reemplaza) una fuente con todos sus fragmentos, en una transacción. Lo usa el script de ingesta. */
export async function ingestSource(sql: Sql, s: SourceInput): Promise<number> {
  const now = new Date().toISOString();
  await sql.begin(async (tx) => {
    await tx`
      INSERT INTO evidence_sources (id, specialty, title, publisher, kind, url, published_on, version, country, license_note,
                                    reviewed_by, reviewed_on, review_due_on, active, created_at)
      VALUES (${s.id}, ${s.specialty}, ${s.title}, ${s.publisher}, ${s.kind}, ${s.url}, ${s.publishedOn}, ${s.version}, ${s.country},
              ${s.licenseNote}, ${s.reviewedBy}, ${s.reviewedOn}, ${s.reviewDueOn}, true, ${now})
      ON CONFLICT (id) DO UPDATE SET specialty = EXCLUDED.specialty, title = EXCLUDED.title, publisher = EXCLUDED.publisher,
        kind = EXCLUDED.kind, url = EXCLUDED.url, published_on = EXCLUDED.published_on, version = EXCLUDED.version,
        country = EXCLUDED.country, license_note = EXCLUDED.license_note, reviewed_by = EXCLUDED.reviewed_by,
        reviewed_on = EXCLUDED.reviewed_on, review_due_on = EXCLUDED.review_due_on, active = true`;
    await tx`DELETE FROM evidence_chunks WHERE source_id = ${s.id}`;
    for (const [i, c] of s.chunks.entries()) {
      await tx`
        INSERT INTO evidence_chunks (id, source_id, specialty, topic, recommendation, grade, locator, created_at)
        VALUES (${`${s.id}-${String(i + 1).padStart(3, "0")}`}, ${s.id}, ${s.specialty}, ${c.topic}, ${c.recommendation},
                ${c.grade}, ${c.locator}, ${now})`;
    }
  });
  return s.chunks.length;
}
